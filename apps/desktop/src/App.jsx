import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AssistantCore } from './components/AssistantCore.jsx';
import { AuthScreen } from './components/AuthScreen.jsx';
import { ChatArea } from './components/ChatArea.jsx';
import { ModeSelectionScreen } from './components/ModeSelectionScreen.jsx';
import { SettingsModal } from './components/SettingsModal.jsx';
import { Sidebar } from './components/Sidebar.jsx';
import { TaskHistoryModal } from './components/TaskHistoryModal.jsx';
import { TopBar } from './components/TopBar.jsx';
import { VoiceWorkspace } from './components/VoiceWorkspace.jsx';
import {
  buildUnsupportedInstructionMessage,
  createConversation,
  formatTime,
} from './data/demoAssistant.js';
import { extractConversationContext } from './data/goalEngine.js';
import {
  buildExecutionPlan,
  buildPlanFromAiResponse,
  sanitizeUserMessageForDisplay,
} from './data/taskPlanner.js';
import {
  TASK_LIFECYCLE_STATES,
  runOrchestratedPlan,
  summarizeOrchestratedPlan,
} from './services/taskOrchestrator.js';
import { createApiClient } from './services/apiClient.js';
import { executeActionSafely, inspectDesktopBridge } from './services/desktopBridge.js';
import { getAuthClient, signOutUser, subscribeToAuthState } from './services/firebase.js';
import { parseSpokenTranscript } from './services/voiceEngine.js';
import { createBackendHealthMonitor } from './utils/backendHealthMonitor.js';
import { createTabChordTracker } from './utils/shortcuts.js';
import {
  mergeLiveTaskIntoHistory,
  normalizeRestoredTaskList,
} from './utils/taskHistory.js';
import './App.css';

const DEFAULT_SHORTCUTS = {
  inAppChordVoice: 'Tab+V',
  inAppChordChat: 'Tab+C',
  globalVoice: 'CommandOrControl+Shift+V',
  globalChat: 'CommandOrControl+Shift+C',
};

function readLocalPreferredMode(uid) {
  if (!uid || typeof window === 'undefined' || !window.localStorage) {
    return null;
  }
  try {
    const val = window.localStorage.getItem(`astrix:mode:${uid}`);
    return val === 'voice' || val === 'chat' ? val : null;
  } catch {
    return null;
  }
}

function writeLocalPreferredMode(uid, mode) {
  if (!uid || typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    if (mode === 'voice' || mode === 'chat') {
      window.localStorage.setItem(`astrix:mode:${uid}`, mode);
    } else {
      window.localStorage.removeItem(`astrix:mode:${uid}`);
    }
  } catch {
    // Ignore storage quota errors
  }
}

const DEFAULT_PERMISSIONS = {
  allowSafeActions: true,
  allowWorkspaceFiles: true,
  requireConfirmationForFinancial: true,
  requireConfirmationForAuth: true,
  requireConfirmationForSensitive: true,
};

function formatIsoTime(isoString) {
  if (!isoString) {
    return formatTime();
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return formatTime();
  }
  return formatTime(date);
}

function summarizePlanOutcome(plan) {
  return summarizeOrchestratedPlan(plan, plan?.lifecycleState || TASK_LIFECYCLE_STATES.RUNNING);
}

function App() {
  const [authStatus, setAuthStatus] = useState('loading'); // 'loading' | 'unauthenticated' | 'authenticated'
  const [sessionNotice, setSessionNotice] = useState('');
  const [backendNotice, setBackendNotice] = useState('');

  const [userProfile, setUserProfile] = useState(null);
  const [devices, setDevices] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [persistedTasks, setPersistedTasks] = useState([]);
  const [inspectedTask, setInspectedTask] = useState(null);
  const [activeConversationId, setActiveConversationId] = useState(null);
  const [inputValue, setInputValue] = useState('');
  const [status, setStatus] = useState('Idle');
  const [executionStage, setExecutionStage] = useState('idle');
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [assistantName, setAssistantName] = useState('ASTRIX');
  const [reducedMotion, setReducedMotion] = useState(false);
  const [permissions, setPermissions] = useState(DEFAULT_PERMISSIONS);
  const [activeMode, setActiveMode] = useState('select'); // 'select' | 'voice' | 'chat'
  const [preferredMode, setPreferredMode] = useState(null); // 'voice' | 'chat' | null
  const [wakeWordEnabled, setWakeWordEnabled] = useState(false);
  const [voiceLocale, setVoiceLocale] = useState('auto');
  const [voiceModel, setVoiceModel] = useState('base.en');
  const [voiceEngineStatus, setVoiceEngineStatus] = useState(null);
  const [backgroundSettings, setBackgroundSettings] = useState(null);
  const [shortcuts, setShortcuts] = useState(DEFAULT_SHORTCUTS);

  const timersRef = useRef([]);
  const taskControlsRef = useRef(new Map());
  const activeUidRef = useRef(null);
  const miniTriggerHandlerRef = useRef(null);
  const miniCommandHandlerRef = useRef(null);
  const assistantNameDebounceRef = useRef(null);
  const assistantNameSeqRef = useRef(0);
  const preferencesSeqRef = useRef(0);

  const clearPendingTimers = useCallback(() => {
    timersRef.current.forEach((timerId) => clearTimeout(timerId));
    timersRef.current = [];
    if (assistantNameDebounceRef.current) {
      clearTimeout(assistantNameDebounceRef.current);
      assistantNameDebounceRef.current = null;
    }
  }, []);

  const syncElectronPermissions = useCallback(async (nextPolicy) => {
    const desktopApi = typeof window !== 'undefined' ? window.desktopAPI : null;
    if (desktopApi && typeof desktopApi.updatePermissions === 'function') {
      try {
        await desktopApi.updatePermissions(nextPolicy);
      } catch {
        // Ignore when running outside Electron
      }
    }
  }, []);

  const syncElectronSession = useCallback(async (firebaseUser) => {
    const desktopApi = typeof window !== 'undefined' ? window.desktopAPI : null;
    if (!desktopApi || typeof desktopApi.authorizeSession !== 'function') {
      return;
    }
    try {
      const idToken = await firebaseUser.getIdToken();
      await desktopApi.authorizeSession(idToken);
    } catch {
      // Main process remains locked if token verification fails
    }
  }, []);

  const clearElectronSession = useCallback(async () => {
    const desktopApi = typeof window !== 'undefined' ? window.desktopAPI : null;
    if (desktopApi && typeof desktopApi.clearSession === 'function') {
      try {
        await desktopApi.clearSession();
      } catch {
        // Ignore outside Electron
      }
    }
  }, []);

  const clearUserScopedState = useCallback(() => {
    clearPendingTimers();
    taskControlsRef.current.forEach((ctrl) => {
      ctrl.cancelled = true;
    });
    taskControlsRef.current.clear();
    activeUidRef.current = null;
    setUserProfile(null);
    setDevices([]);
    setConversations([]);
    setPersistedTasks([]);
    setInspectedTask(null);
    setActiveConversationId(null);
    setInputValue('');
    setStatus('Idle');
    setIsSettingsOpen(false);
    setAssistantName('ASTRIX');
    setReducedMotion(false);
    setPermissions(DEFAULT_PERMISSIONS);
    setActiveMode('select');
    setPreferredMode(null);
    setWakeWordEnabled(false);
    setVoiceLocale('auto');
    setVoiceModel('base.en');
    setVoiceEngineStatus(null);
    setShortcuts(DEFAULT_SHORTCUTS);
    setBackendNotice('');
    clearElectronSession();
  }, [clearElectronSession, clearPendingTimers]);

  const handleSessionExpired = useCallback(async () => {
    setSessionNotice('Your session expired. Please sign in again.');
    clearUserScopedState();
    setAuthStatus('unauthenticated');
    try {
      await signOutUser();
    } catch {
      // Ignore signOut cleanup error
    }
  }, [clearUserScopedState]);

  const apiClient = useMemo(() => createApiClient(), []);

  useEffect(() => {
    apiClient.setSessionExpiredHandler(handleSessionExpired);
  }, [apiClient, handleSessionExpired]);

  const registerCurrentDevice = useCallback(async () => {
    const desktopApi = typeof window !== 'undefined' ? window.desktopAPI : null;
    let identity = {
      deviceId: 'web-browser-session',
      deviceName: 'Browser Preview',
      platform: 'win32',
    };
    let detectedVersion = '0.1.0';
    if (desktopApi && typeof desktopApi.getDeviceIdentity === 'function') {
      try {
        identity = await desktopApi.getDeviceIdentity();
      } catch {
        // Use fallback identity
      }
    }
    if (desktopApi && typeof desktopApi.getBridgeStatus === 'function') {
      try {
        const statusInfo = await desktopApi.getBridgeStatus();
        if (typeof statusInfo?.appVersion === 'string' && statusInfo.appVersion.trim()) {
          detectedVersion = statusInfo.appVersion.trim();
        }
      } catch {
        // Keep default version
      }
    }

    await apiClient.registerDevice({
      deviceId: identity.deviceId,
      deviceName: identity.deviceName,
      platform: identity.platform || 'win32',
      appVersion: detectedVersion,
    });
    const listRes = await apiClient.listDevices();
    setDevices(listRes.devices || []);
  }, [apiClient]);

  const hydrateAuthenticatedUser = useCallback(
    async (firebaseUser) => {
      setBackendNotice('');
      setSessionNotice('');
      try {
        const authRes = await apiClient.verifySession();
        if (activeUidRef.current !== firebaseUser.uid) {
          return;
        }
        const desktopApiForSession = typeof window !== 'undefined' ? window.desktopAPI : null;
        if (desktopApiForSession && typeof desktopApiForSession.getBridgeStatus === 'function') {
          try {
            const bridgeStatus = await desktopApiForSession.getBridgeStatus();
            if (!bridgeStatus?.sessionAuthorized) {
              await syncElectronSession(firebaseUser);
            }
          } catch {
            // Non-fatal
          }
        }
        if (desktopApiForSession && typeof desktopApiForSession.getBackgroundSettings === 'function') {
          try {
            const bgState = await desktopApiForSession.getBackgroundSettings();
            if (bgState && typeof bgState === 'object') {
              setBackgroundSettings(bgState);
            }
          } catch {
            // Locked or unavailable
          }
        }
        setUserProfile(
          authRes.profile || {
            uid: firebaseUser.uid,
            email: firebaseUser.email || '',
            displayName: firebaseUser.displayName || firebaseUser.email || 'User',
          },
        );

        const prefRes = await apiClient.getPreferences();
        if (activeUidRef.current !== firebaseUser.uid) {
          return;
        }
        const prefs = prefRes.preferences;
        if (prefs?.assistantSettings?.assistantName) {
          setAssistantName(
            prefs.assistantSettings.assistantName === 'Personal AI'
              ? 'ASTRIX'
              : prefs.assistantSettings.assistantName,
          );
        }
        if (prefs?.voiceSettings) {
          setWakeWordEnabled(Boolean(prefs.voiceSettings.wakeWordEnabled));
          if (typeof prefs.voiceSettings.preferredLocale === 'string' && prefs.voiceSettings.preferredLocale) {
            setVoiceLocale(prefs.voiceSettings.preferredLocale);
          }
          if (
            prefs.voiceSettings.whisperModel === 'base.en' ||
            prefs.voiceSettings.whisperModel === 'small.en'
          ) {
            setVoiceModel(prefs.voiceSettings.whisperModel);
          }
        }
        if (prefs?.interfaceSettings) {
          setReducedMotion(Boolean(prefs.interfaceSettings.reducedMotion));
          const serverPreferred = prefs.interfaceSettings.preferredMode;
          const resolvedPreferred =
            serverPreferred === 'voice' || serverPreferred === 'chat'
              ? serverPreferred
              : readLocalPreferredMode(firebaseUser.uid);
          setPreferredMode(resolvedPreferred);
          setActiveMode(resolvedPreferred || 'select');

          if (prefs.interfaceSettings.shortcuts) {
            const loadedShortcuts = {
              ...DEFAULT_SHORTCUTS,
              ...prefs.interfaceSettings.shortcuts,
            };
            setShortcuts(loadedShortcuts);
            const desktopApi = typeof window !== 'undefined' ? window.desktopAPI : null;
            if (desktopApi && typeof desktopApi.updateShortcuts === 'function') {
              desktopApi.updateShortcuts(loadedShortcuts).catch(() => {});
            }
          }
        } else {
          const fallbackPreferred = readLocalPreferredMode(firebaseUser.uid);
          setPreferredMode(fallbackPreferred);
          setActiveMode(fallbackPreferred || 'select');
        }
        if (prefs?.permissionSettings) {
          const enforcedPolicy = {
            allowSafeActions: Boolean(prefs.permissionSettings.allowSafeActions),
            allowWorkspaceFiles: Boolean(prefs.permissionSettings.allowWorkspaceFiles),
            requireConfirmationForFinancial: true,
            requireConfirmationForAuth: true,
            requireConfirmationForSensitive: true,
          };
          setPermissions(enforcedPolicy);
          syncElectronPermissions(enforcedPolicy);
        }

        const [convRes, taskRes] = await Promise.all([
          apiClient.listConversations(),
          apiClient.listTasks().catch(() => ({ tasks: [] })),
        ]);
        if (activeUidRef.current !== firebaseUser.uid) {
          return;
        }

        let convList = (convRes.conversations || []).map((c) => ({
          ...c,
          updatedAtLabel: formatIsoTime(c.updatedAt),
          messages: null,
        }));

        if (convList.length === 0) {
          const created = await apiClient.createConversation('Current Session');
          convList = [
            {
              ...created.conversation,
              updatedAtLabel: formatIsoTime(created.conversation.updatedAt),
              messages: [],
            },
          ];
        } else {
          const firstId = convList[0].id;
          const msgRes = await apiClient.getConversationMessages(firstId);
          convList[0].messages = (msgRes.messages || []).map((m) => ({
            ...m,
            timestamp: formatIsoTime(m.createdAt),
            plan: null,
          }));
        }

        if (activeUidRef.current !== firebaseUser.uid) {
          return;
        }

        const restoredTasks = normalizeRestoredTaskList(taskRes?.tasks || []);
        setPersistedTasks((prev) => {
          const restoredIds = new Set(restoredTasks.map((t) => t.taskId));
          const livePending = (Array.isArray(prev) ? prev : []).filter(
            (t) => !restoredIds.has(t.taskId),
          );
          return [...livePending, ...restoredTasks].slice(0, 30);
        });
        setConversations(convList);
        setActiveConversationId(convList[0].id);

        try {
          await registerCurrentDevice();
        } catch {
          // Non-fatal if device sync fails
        }
      } catch (error) {
        if (activeUidRef.current !== firebaseUser.uid) {
          return;
        }
        // Check if backend server itself is actually reachable before declaring it offline
        const healthCheck = await apiClient.checkHealth();
        if (activeUidRef.current !== firebaseUser.uid) {
          return;
        }
        // Fallback to local user-isolated session when backend is offline
        setUserProfile({
          uid: firebaseUser.uid,
          email: firebaseUser.email || '',
          displayName: firebaseUser.displayName || firebaseUser.email || 'User',
        });
        const localConv = {
          ...createConversation('Current Session', []),
          updatedAtLabel: formatTime(),
          localOnly: true,
        };
        setConversations([localConv]);
        setActiveConversationId(localConv.id);
        const isServerMissingFirebase =
          error?.code === 'FIREBASE_NOT_CONFIGURED' ||
          error?.code === 'AUTH_NOT_CONFIGURED' ||
          error?.code === 'FIRESTORE_NOT_CONFIGURED' ||
          error?.code === 'FIRESTORE_DATABASE_NOT_CREATED' ||
          error?.status === 503;

        setBackendNotice(
          error?.code === 'FIRESTORE_DATABASE_NOT_CREATED'
            ? 'Backend server is running and Firebase Auth succeeded, but Cloud Firestore (default) database is not created yet in Firebase Console. Create Firestore Database to enable cloud sync; local Electron actions remain available.'
            : isServerMissingFirebase
              ? 'Backend server is running, but Firebase Admin credentials are not configured in backend/.env yet (HTTP 503). Cloud sync is paused; Electron local device actions still run after sign-in.'
              : healthCheck?.offline
                ? `Backend server is offline (${error.message}). Local device execution remains active.`
                : `Backend sync notice (${error.message}). Local device execution remains active.`,
        );
        const fallbackMode = readLocalPreferredMode(firebaseUser.uid);
        setPreferredMode(fallbackMode);
        setActiveMode(fallbackMode || 'select');
      }
    },
    [apiClient, registerCurrentDevice, syncElectronPermissions, syncElectronSession],
  );

  useEffect(() => {
    const unsubscribe = subscribeToAuthState(async (firebaseUser) => {
      if (!firebaseUser) {
        clearUserScopedState();
        setAuthStatus('unauthenticated');
        return;
      }

      setAuthStatus('authenticated');
      await syncElectronSession(firebaseUser);
      if (activeUidRef.current !== firebaseUser.uid) {
        activeUidRef.current = firebaseUser.uid;
        hydrateAuthenticatedUser(firebaseUser);
      }
    });

    return () => {
      unsubscribe();
      clearPendingTimers();
    };
  }, [clearPendingTimers, clearUserScopedState, hydrateAuthenticatedUser, syncElectronSession]);

  useEffect(() => {
    if (authStatus !== 'authenticated') {
      return undefined;
    }

    const monitor = createBackendHealthMonitor({
      checkHealth: () => apiClient.checkHealth(),
      retryIntervalMs: 5000,
      heartbeatIntervalMs: 30000,
      onRecovered: async () => {
        setBackendNotice('');
        const currentUser = getAuthClient()?.currentUser;
        if (currentUser && activeUidRef.current === currentUser.uid) {
          await hydrateAuthenticatedUser(currentUser);
        }
      },
      onOffline: (reason) => {
        setBackendNotice(
          `Backend server is offline (${reason || 'Failed to fetch'}). Local device execution remains active.`,
        );
      },
    });

    monitor.start({ initiallyOffline: Boolean(backendNotice) });
    return () => monitor.stop();
  }, [apiClient, authStatus, backendNotice, hydrateAuthenticatedUser]);

  const activeConversation =
    conversations.find((item) => item.id === activeConversationId) || conversations[0] || null;

  const effectiveAssistantName = assistantName.trim() || 'ASTRIX';

  const switchMode = useCallback((nextMode) => {
    if (nextMode === 'voice' || nextMode === 'chat' || nextMode === 'select') {
      setActiveMode(nextMode);
    }
  }, []);

  useEffect(() => {
    if (authStatus !== 'authenticated') {
      return undefined;
    }

    const chordTracker = createTabChordTracker({
      onSwitchMode: (mode) => switchMode(mode),
    });

    const onKeyDown = (event) => chordTracker.handleKeyDown(event);
    const onKeyUp = (event) => chordTracker.handleKeyUp(event);
    const onBlur = () => chordTracker.reset();

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);

    const desktopApi = typeof window !== 'undefined' ? window.desktopAPI : null;
    const unsubscribeIpc =
      desktopApi && typeof desktopApi.onModeShortcut === 'function'
        ? desktopApi.onModeShortcut((payload) => {
            if (payload?.mode === 'voice' || payload?.mode === 'chat') {
              switchMode(payload.mode);
            }
          })
        : () => {};

    const unsubscribeBgState =
      desktopApi && typeof desktopApi.onBackgroundStateChange === 'function'
        ? desktopApi.onBackgroundStateChange((nextState) => {
            if (nextState && typeof nextState === 'object') {
              setBackgroundSettings(nextState);
            }
          })
        : () => {};

    const unsubscribeMiniListen =
      desktopApi && typeof desktopApi.onTriggerListenFromMini === 'function'
        ? desktopApi.onTriggerListenFromMini(() => {
            miniTriggerHandlerRef.current?.();
          })
        : () => {};

    const unsubscribeMiniCmd =
      desktopApi && typeof desktopApi.onMiniCommand === 'function'
        ? desktopApi.onMiniCommand((payload) => {
            if (payload?.text) {
              miniCommandHandlerRef.current?.(payload.text);
            }
          })
        : () => {};

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      unsubscribeIpc();
      unsubscribeBgState();
      unsubscribeMiniListen();
      unsubscribeMiniCmd();
    };
  }, [authStatus, switchMode]);

  function updatePlanInConversation(conversationId, messageId, updater) {
    setConversations((prev) =>
      prev.map((conv) => {
        if (conv.id !== conversationId) {
          return conv;
        }
        return {
          ...conv,
          messages: (conv.messages || []).map((msg) => {
            if (msg.id !== messageId || !msg.plan) {
              return msg;
            }
            const nextPlan = updater(msg.plan);
            return {
              ...msg,
              content: summarizePlanOutcome(nextPlan),
              plan: nextPlan,
            };
          }),
        };
      }),
    );
  }

  async function persistMessageIfSynced(conversation, messagePayload) {
    if (!conversation || conversation.localOnly) {
      return;
    }
    try {
      await apiClient.saveConversationMessage(conversation.id, messagePayload);
    } catch {
      // Do not crash active workflow if backend persistence fails temporarily
    }
  }

  async function persistTaskRecord(taskPayload) {
    if (!activeUidRef.current || !taskPayload?.taskId) {
      return;
    }
    const localSnapshot = {
      ...taskPayload,
      updatedAt: new Date().toISOString(),
    };
    setPersistedTasks((prev) => mergeLiveTaskIntoHistory(prev, localSnapshot));
    try {
      await apiClient.upsertTask(taskPayload);
    } catch {
      // Offline local task execution remains uninterrupted
    }
  }

  function findMessageAndPlan(messageId) {
    for (const conv of conversations) {
      const msg = (conv.messages || []).find((m) => m.id === messageId);
      if (msg?.plan) {
        return { conversation: conv, message: msg };
      }
    }
    return null;
  }

  function handlePauseTask(messageId) {
    const ctrl = taskControlsRef.current.get(messageId);
    if (ctrl) {
      ctrl.paused = true;
    }
    const found = findMessageAndPlan(messageId);
    if (!found) return;
    const pausedPlan = {
      ...found.message.plan,
      lifecycleState: TASK_LIFECYCLE_STATES.PAUSED,
    };
    updatePlanInConversation(found.conversation.id, messageId, () => pausedPlan);
    setStatus('Idle');
    setExecutionStage('idle');
  }

  function handleResumeTask(messageId) {
    const found = findMessageAndPlan(messageId);
    if (!found) return;
    const ctrl = taskControlsRef.current.get(messageId) || { paused: false, cancelled: false };
    ctrl.paused = false;
    ctrl.cancelled = false;
    taskControlsRef.current.set(messageId, ctrl);
    runPlanSteps(found.conversation, messageId, found.message.plan);
  }

  function handleCancelTask(messageId) {
    const ctrl = taskControlsRef.current.get(messageId);
    if (ctrl) {
      ctrl.cancelled = true;
      ctrl.paused = false;
    }
    const found = findMessageAndPlan(messageId);
    if (!found) return;
    const cancelledPlan = {
      ...found.message.plan,
      lifecycleState: TASK_LIFECYCLE_STATES.CANCELLED,
      steps: found.message.plan.steps.map((s) =>
        s.status === 'pending' || s.status === 'running' || s.status === 'awaiting_approval' || s.status === 'paused'
          ? { ...s, status: 'cancelled', result: { ok: false, status: 'cancelled', message: 'Cancelled by user.' } }
          : s,
      ),
    };
    updatePlanInConversation(found.conversation.id, messageId, () => cancelledPlan);
    setStatus('Idle');
    setExecutionStage('failed');
  }

  async function runPlanSteps(conversation, messageId, initialPlan, approvedStepId = null) {
    const conversationId = conversation.id;
    const taskId = initialPlan.taskId || `task-${messageId.replace(/[^A-Za-z0-9_-]/g, '')}`;
    const existingCtrl = taskControlsRef.current.get(messageId) || {
      paused: false,
      cancelled: false,
    };
    existingCtrl.paused = false;
    existingCtrl.cancelled = false;
    taskControlsRef.current.set(messageId, existingCtrl);

    setStatus('Responding');
    setExecutionStage('executing');

    const finalPlan = await runOrchestratedPlan({
      taskId,
      initialPlan,
      permissions,
      approvedStepId,
      controlRef: { current: existingCtrl },
      executeStep: (payload) => executeActionSafely(payload),
      onLifecycleChange: (lifecycleState) => {
        if (lifecycleState === TASK_LIFECYCLE_STATES.AWAITING_PERMISSION) {
          setStatus('Idle');
          setExecutionStage('awaiting_approval');
        } else if (lifecycleState === TASK_LIFECYCLE_STATES.PAUSED) {
          setStatus('Idle');
          setExecutionStage('idle');
        } else if (
          lifecycleState === TASK_LIFECYCLE_STATES.RUNNING ||
          lifecycleState === TASK_LIFECYCLE_STATES.WAITING_FOR_APPLICATION ||
          lifecycleState === TASK_LIFECYCLE_STATES.RETRYING ||
          lifecycleState === TASK_LIFECYCLE_STATES.RESUMING
        ) {
          setStatus('Responding');
          setExecutionStage('executing');
        }
      },
      onPlanUpdate: (updatedPlan, lifecycleState) => {
        updatePlanInConversation(conversationId, messageId, () => ({
          ...updatedPlan,
          lifecycleState,
        }));
      },
    });

    const finalLifecycle = finalPlan.lifecycleState || TASK_LIFECYCLE_STATES.COMPLETED;
    if (finalLifecycle === TASK_LIFECYCLE_STATES.AWAITING_PERMISSION) {
      setStatus('Idle');
      setExecutionStage('awaiting_approval');
    } else if (finalLifecycle === TASK_LIFECYCLE_STATES.PAUSED) {
      setStatus('Idle');
      setExecutionStage('idle');
    } else if (
      finalLifecycle === TASK_LIFECYCLE_STATES.PARTIALLY_COMPLETED ||
      finalLifecycle === TASK_LIFECYCLE_STATES.FAILED ||
      finalLifecycle === TASK_LIFECYCLE_STATES.CANCELLED
    ) {
      setStatus('Idle');
      setExecutionStage('failed');
    } else {
      setStatus('Idle');
      setExecutionStage('completed');
    }

    const executedCount = finalPlan.steps.filter((s) => s.status === 'executed').length;
    const summaryText = summarizeOrchestratedPlan(finalPlan, finalLifecycle);

    persistTaskRecord({
      taskId,
      instruction:
        finalPlan.goalAnalysis?.originalInstruction || finalPlan.title || 'Task Execution',
      goalSummary: finalPlan.goalAnalysis?.goalSummary || finalPlan.summary || '',
      sourceMode: activeMode === 'voice' ? 'voice' : 'chat',
      targetApp: finalPlan.goalAnalysis?.targetApp || '',
      lifecycleState: finalLifecycle,
      currentStepLabel: finalPlan.currentStepLabel || '',
      totalSteps: finalPlan.steps.length,
      completedSteps: executedCount,
      retryCount: Number(finalPlan.retryCount || 0),
      statusMessage: summaryText,
      steps: finalPlan.steps.map((s) => ({
        stepId: s.stepId,
        actionId: s.actionId,
        label: s.label,
        status: s.status,
        attempts: Number(s.attempts || 0),
        resultMessage: s.result?.message || '',
      })),
    });

    if (
      finalLifecycle === TASK_LIFECYCLE_STATES.COMPLETED ||
      finalLifecycle === TASK_LIFECYCLE_STATES.PARTIALLY_COMPLETED ||
      finalLifecycle === TASK_LIFECYCLE_STATES.FAILED ||
      finalLifecycle === TASK_LIFECYCLE_STATES.CANCELLED
    ) {
      await persistMessageIfSynced(conversation, {
        role: 'assistant',
        content: summaryText,
        status: finalLifecycle === TASK_LIFECYCLE_STATES.COMPLETED ? 'completed' : 'incomplete',
        planSummary: {
          title: finalPlan.title,
          totalSteps: finalPlan.steps.length,
          completedSteps: executedCount,
        },
      });
    }
  }

  function sendTextMessage(rawText) {
    if (!activeConversation) {
      return;
    }
    const sanitizedText = sanitizeUserMessageForDisplay(rawText).trim();
    if (!sanitizedText || status === 'Thinking' || status === 'Responding') {
      return;
    }

    const targetConversation = activeConversation;
    const targetId = targetConversation.id;
    const timestamp = formatTime();

    const userMessage = {
      id: `msg-${Date.now()}-user`,
      role: 'user',
      content: sanitizedText,
      timestamp,
    };

    setConversations((prev) =>
      prev.map((conv) => {
        if (conv.id !== targetId) {
          return conv;
        }
        const currentMessages = conv.messages || [];
        const shouldRename =
          currentMessages.length === 0 &&
          (conv.title === 'Current Session' || conv.title === 'New Session');
        return {
          ...conv,
          title: shouldRename
            ? sanitizedText.slice(0, 32) + (sanitizedText.length > 32 ? '…' : '')
            : conv.title,
          updatedAtLabel: timestamp,
          lastMessagePreview: sanitizedText,
          messages: [...currentMessages, userMessage],
        };
      }),
    );

    persistMessageIfSynced(targetConversation, {
      role: 'user',
      content: sanitizedText,
      status: 'sent',
    });

    setInputValue('');
    setStatus('Thinking');
    setExecutionStage('understanding');
    clearPendingTimers();

    const planStageTimer = setTimeout(() => {
      setExecutionStage('planning');
    }, 140);

    const planTimer = setTimeout(async () => {
      const conversationContext = extractConversationContext(targetConversation.messages);
      let planned = buildExecutionPlan(sanitizedText, { context: conversationContext });

      const canConsultAiPlanner =
        (!planned ||
          (planned.kind === 'unsupported_capability' &&
            (!planned.missingCapabilities || planned.missingCapabilities.length === 0))) &&
        !targetConversation.localOnly;

      if (canConsultAiPlanner) {
        try {
          const aiRes = await apiClient.planWithAI(sanitizedText, conversationContext);
          const aiBuilt = buildPlanFromAiResponse(aiRes, sanitizedText);
          if (aiBuilt) {
            planned = aiBuilt;
          }
        } catch {
          // Local goal engine / capability gap notice remains authoritative fallback
        }
      }

      const replyTime = formatTime();
      const assistantMessageId = `msg-${Date.now()}-assistant`;

      if (
        !planned ||
        planned.kind === 'blocked' ||
        planned.kind === 'clarification' ||
        planned.kind === 'unsupported_capability'
      ) {
        const replyContent = planned
          ? planned.summary
          : buildUnsupportedInstructionMessage(sanitizedText);
        const assistantMessage = {
          id: assistantMessageId,
          role: 'assistant',
          content: replyContent,
          plan: null,
          timestamp: replyTime,
        };

        setConversations((prev) =>
          prev.map((conv) =>
            conv.id === targetId
              ? {
                  ...conv,
                  updatedAtLabel: replyTime,
                  lastMessagePreview: replyContent,
                  messages: [...(conv.messages || []), assistantMessage],
                }
              : conv,
          ),
        );
        persistMessageIfSynced(targetConversation, {
          role: 'assistant',
          content: replyContent,
          status: 'completed',
        });
        setStatus('Idle');
        setExecutionStage(planned?.kind === 'clarification' ? 'awaiting_approval' : 'failed');
        return;
      }

      setExecutionStage('planning');
      const assistantMessage = {
        id: assistantMessageId,
        role: 'assistant',
        content: planned.summary,
        plan: planned,
        timestamp: replyTime,
      };

      setConversations((prev) =>
        prev.map((conv) =>
          conv.id === targetId
            ? {
                ...conv,
                updatedAtLabel: replyTime,
                lastMessagePreview: planned.summary,
                messages: [...(conv.messages || []), assistantMessage],
              }
            : conv,
        ),
      );

      runPlanSteps(targetConversation, assistantMessageId, planned);
    }, 320);

    timersRef.current.push(planStageTimer, planTimer);
  }

  function handleRerunPersistedTask(task) {
    if (!task?.instruction || status === 'Thinking' || status === 'Responding') {
      return;
    }
    setInspectedTask(null);
    if (activeMode === 'select') {
      setActiveMode('chat');
    }
    sendTextMessage(task.instruction);
  }

  function handleApproveStep(messageId, stepId) {
    if (!activeConversation) {
      return;
    }
    const targetMsg = (activeConversation.messages || []).find((m) => m.id === messageId);
    if (!targetMsg?.plan) {
      return;
    }
    runPlanSteps(activeConversation, messageId, targetMsg.plan, stepId);
  }

  function handleDenyStep(messageId, stepId) {
    if (!activeConversation) {
      return;
    }
    const targetMsg = (activeConversation.messages || []).find((m) => m.id === messageId);
    if (!targetMsg?.plan) {
      return;
    }

    const updatedSteps = targetMsg.plan.steps.map((step) => {
      if (step.stepId === stepId) {
        return {
          ...step,
          status: 'denied',
          result: {
            ok: false,
            status: 'denied',
            message: 'Action denied by user. Nothing was executed.',
          },
        };
      }
      if (step.dependsOn.includes(stepId) && step.status === 'pending') {
        return {
          ...step,
          status: 'blocked',
          result: {
            ok: false,
            status: 'blocked',
            message: `Skipped because prerequisite "${stepId}" was denied.`,
          },
        };
      }
      return step;
    });

    const nextPlan = { ...targetMsg.plan, steps: updatedSteps };
    updatePlanInConversation(activeConversation.id, messageId, () => nextPlan);
    persistMessageIfSynced(activeConversation, {
      role: 'assistant',
      content: summarizePlanOutcome(nextPlan),
      status: 'incomplete',
    });
  }

  async function handleNewConversation() {
    clearPendingTimers();
    setStatus('Idle');
    setInputValue('');

    try {
      const res = await apiClient.createConversation('New Session');
      const created = {
        ...res.conversation,
        updatedAtLabel: formatIsoTime(res.conversation.updatedAt),
        messages: [],
      };
      setConversations((prev) => [created, ...prev]);
      setActiveConversationId(created.id);
    } catch {
      const fresh = {
        ...createConversation('New Session', []),
        updatedAtLabel: formatTime(),
        localOnly: true,
      };
      setConversations((prev) => [fresh, ...prev]);
      setActiveConversationId(fresh.id);
    }
  }

  async function handleSelectConversation(id) {
    if (!activeConversation || id === activeConversation.id) {
      return;
    }
    clearPendingTimers();
    setStatus('Idle');
    setActiveConversationId(id);

    const target = conversations.find((c) => c.id === id);
    if (target && target.messages === null && !target.localOnly) {
      try {
        const res = await apiClient.getConversationMessages(id);
        const loaded = (res.messages || []).map((m) => ({
          ...m,
          timestamp: formatIsoTime(m.createdAt),
          plan: null,
        }));
        setConversations((prev) =>
          prev.map((conv) => (conv.id === id ? { ...conv, messages: loaded } : conv)),
        );
      } catch {
        setConversations((prev) =>
          prev.map((conv) => (conv.id === id ? { ...conv, messages: [] } : conv)),
        );
      }
    }
  }

  async function handleDeleteConversation(id) {
    const target = conversations.find((c) => c.id === id);
    if (!target || conversations.length <= 1) {
      return;
    }
    if (!target.localOnly) {
      try {
        await apiClient.deleteConversation(id);
      } catch {
        // Ignore delete failure if backend unreachable
      }
    }
    setConversations((prev) => {
      const remaining = prev.filter((c) => c.id !== id);
      if (activeConversationId === id && remaining.length > 0) {
        setActiveConversationId(remaining[0].id);
      }
      return remaining;
    });
  }

  async function handleClearChat() {
    if (!activeConversation) {
      return;
    }
    const targetConv = activeConversation;
    const capturedUid = activeUidRef.current;
    clearPendingTimers();
    setStatus('Idle');

    setConversations((prev) =>
      prev.map((conv) =>
        conv.id === targetConv.id
          ? {
              ...conv,
              title: 'Current Session',
              updatedAtLabel: formatTime(),
              lastMessagePreview: '',
              messages: [],
            }
          : conv,
      ),
    );

    if (!targetConv.localOnly) {
      try {
        await apiClient.clearConversationMessages(targetConv.id);
      } catch (error) {
        if (activeUidRef.current === capturedUid) {
          setBackendNotice(
            `Could not clear cloud conversation history (${error.message}). Previous messages may reappear when reloading.`,
          );
        }
      }
    }
  }

  async function handleSaveProfile(updates) {
    const res = await apiClient.updateProfile(updates);
    if (res.profile) {
      setUserProfile(res.profile);
    }
  }

  async function handleUnregisterDevice(deviceId) {
    try {
      await apiClient.unregisterDevice(deviceId);
      setDevices((prev) => prev.filter((d) => d.id !== deviceId));
    } catch {
      // Ignore if offline
    }
  }

  async function handleUpdatePermissions(nextPermissions) {
    const capturedUid = activeUidRef.current;
    const requestSeq = ++preferencesSeqRef.current;
    const enforced = {
      allowSafeActions: Boolean(nextPermissions.allowSafeActions),
      allowWorkspaceFiles: Boolean(nextPermissions.allowWorkspaceFiles),
      requireConfirmationForFinancial: true,
      requireConfirmationForAuth: true,
      requireConfirmationForSensitive: true,
    };
    setPermissions(enforced);
    syncElectronPermissions(enforced);

    try {
      const res = await apiClient.updatePreferences({ permissionSettings: enforced });
      if (
        activeUidRef.current === capturedUid &&
        requestSeq === preferencesSeqRef.current &&
        res?.preferences?.permissionSettings
      ) {
        setPermissions(res.preferences.permissionSettings);
      }
    } catch {
      // Keep local policy when backend offline
    }
  }

  function handleChangeAssistantName(nextName) {
    setAssistantName(nextName);
    if (assistantNameDebounceRef.current) {
      clearTimeout(assistantNameDebounceRef.current);
      assistantNameDebounceRef.current = null;
    }

    const capturedUid = activeUidRef.current;
    if (!capturedUid) {
      return;
    }

    const requestSeq = ++assistantNameSeqRef.current;
    const sanitizedName = nextName.trim() || 'ASTRIX';

    assistantNameDebounceRef.current = setTimeout(async () => {
      assistantNameDebounceRef.current = null;
      if (activeUidRef.current !== capturedUid || requestSeq !== assistantNameSeqRef.current) {
        return;
      }
      try {
        await apiClient.updatePreferences({
          assistantSettings: { assistantName: sanitizedName },
        });
      } catch {
        // Ignore stale or offline preference write failures
      }
    }, 450);
  }

  async function handleToggleReducedMotion() {
    const capturedUid = activeUidRef.current;
    const requestSeq = ++preferencesSeqRef.current;
    const nextValue = !reducedMotion;
    setReducedMotion(nextValue);
    try {
      const res = await apiClient.updatePreferences({
        interfaceSettings: { theme: 'light', reducedMotion: nextValue },
      });
      if (
        activeUidRef.current === capturedUid &&
        requestSeq === preferencesSeqRef.current &&
        res?.preferences?.interfaceSettings
      ) {
        setReducedMotion(Boolean(res.preferences.interfaceSettings.reducedMotion));
      }
    } catch {
      // Ignore when offline
    }
  }

  async function handleSelectInitialMode(chosenMode, remember) {
    setActiveMode(chosenMode);
    if (!remember) {
      return;
    }
    setPreferredMode(chosenMode);
    writeLocalPreferredMode(activeUidRef.current, chosenMode);
    try {
      await apiClient.updatePreferences({
        interfaceSettings: {
          theme: 'light',
          reducedMotion,
          preferredMode: chosenMode,
        },
      });
    } catch {
      // Keep local preference when backend is offline
    }
  }

  async function handleChangePreferredMode(nextPreferredMode) {
    setPreferredMode(nextPreferredMode);
    writeLocalPreferredMode(activeUidRef.current, nextPreferredMode);
    if (nextPreferredMode === 'voice' || nextPreferredMode === 'chat') {
      setActiveMode(nextPreferredMode);
    }
    try {
      await apiClient.updatePreferences({
        interfaceSettings: {
          theme: 'light',
          reducedMotion,
          preferredMode: nextPreferredMode,
        },
      });
    } catch {
      // Ignore when offline
    }
  }

  async function handleToggleWakeWord() {
    const nextValue = !wakeWordEnabled;
    setWakeWordEnabled(nextValue);
    try {
      await apiClient.updatePreferences({
        voiceSettings: {
          enabled: nextValue,
          wakeWordEnabled: nextValue,
          preferredLocale: voiceLocale || 'auto',
          whisperModel: voiceModel,
        },
      });
    } catch {
      // Ignore when offline
    }
  }

  async function handleChangeVoiceLocale(nextLocale) {
    const safeLocale = typeof nextLocale === 'string' && nextLocale ? nextLocale : 'auto';
    setVoiceLocale(safeLocale);
    try {
      await apiClient.updatePreferences({
        voiceSettings: {
          enabled: wakeWordEnabled,
          wakeWordEnabled,
          preferredLocale: safeLocale,
          whisperModel: voiceModel,
        },
      });
    } catch {
      // Ignore when offline
    }
  }

  const refreshVoiceEngineStatus = useCallback(async (modelOverride = voiceModel) => {
    const desktopApi = typeof window !== 'undefined' ? window.desktopAPI : null;
    if (!desktopApi || typeof desktopApi.getVoiceEngineStatus !== 'function') {
      return null;
    }
    try {
      const statusRes = await desktopApi.getVoiceEngineStatus({ model: modelOverride });
      if (statusRes?.ok) {
        setVoiceEngineStatus(statusRes);
      }
      return statusRes;
    } catch {
      return null;
    }
  }, [voiceModel]);

  useEffect(() => {
    if (authStatus !== 'authenticated') {
      return undefined;
    }
    const desktopApi = typeof window !== 'undefined' ? window.desktopAPI : null;
    if (!desktopApi || typeof desktopApi.getVoiceEngineStatus !== 'function') {
      return undefined;
    }
    let active = true;
    desktopApi
      .getVoiceEngineStatus({ model: voiceModel })
      .then((statusRes) => {
        if (active && statusRes?.ok) {
          setVoiceEngineStatus(statusRes);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [authStatus, voiceModel]);

  async function handleChangeVoiceModel(nextModel) {
    const safeModel = nextModel === 'small.en' ? 'small.en' : 'base.en';
    setVoiceModel(safeModel);
    await refreshVoiceEngineStatus(safeModel);
    try {
      await apiClient.updatePreferences({
        voiceSettings: {
          enabled: wakeWordEnabled,
          wakeWordEnabled,
          preferredLocale: voiceLocale || 'auto',
          whisperModel: safeModel,
        },
      });
    } catch {
      // Ignore when offline
    }
  }

  async function handleSetupWhisper(modelOverride = voiceModel) {
    const desktopApi = typeof window !== 'undefined' ? window.desktopAPI : null;
    if (!desktopApi || typeof desktopApi.setupWhisperEngine !== 'function') {
      return { ok: false, message: 'Whisper setup requires the Electron desktop app.' };
    }
    const res = await desktopApi.setupWhisperEngine({ model: modelOverride });
    await refreshVoiceEngineStatus(modelOverride);
    return res;
  }

  async function handleSaveShortcuts(nextShortcuts) {
    const desktopApi = typeof window !== 'undefined' ? window.desktopAPI : null;
    if (desktopApi && typeof desktopApi.updateShortcuts === 'function') {
      const electronRes = await desktopApi.updateShortcuts(nextShortcuts);
      if (!electronRes?.ok) {
        return electronRes;
      }
      const normalized = {
        ...DEFAULT_SHORTCUTS,
        ...electronRes.shortcuts,
      };
      setShortcuts(normalized);
      try {
        await apiClient.updatePreferences({
          interfaceSettings: {
            theme: 'light',
            reducedMotion,
            preferredMode,
            shortcuts: normalized,
          },
        });
      } catch {
        // Offline preference sync is non-fatal
      }
      return { ok: true, shortcuts: normalized };
    }

    const normalized = {
      ...DEFAULT_SHORTCUTS,
      ...nextShortcuts,
    };
    setShortcuts(normalized);
    try {
      await apiClient.updatePreferences({
        interfaceSettings: {
          theme: 'light',
          reducedMotion,
          preferredMode,
          shortcuts: normalized,
        },
      });
    } catch {
      // Offline non-fatal
    }
    return { ok: true, shortcuts: normalized };
  }

  function handleCancelExecution() {
    clearPendingTimers();
    taskControlsRef.current.forEach((ctrl) => {
      ctrl.cancelled = true;
      ctrl.paused = false;
    });
    setStatus('Idle');
    if (!activeConversation) {
      return;
    }
    setConversations((prev) =>
      prev.map((conv) => {
        if (conv.id !== activeConversation.id) {
          return conv;
        }
        return {
          ...conv,
          messages: (conv.messages || []).map((msg) => {
            if (!msg.plan) return msg;
            const hasActive = msg.plan.steps.some(
              (s) => s.status === 'pending' || s.status === 'running' || s.status === 'awaiting_approval',
            );
            if (!hasActive) return msg;
            const updatedSteps = msg.plan.steps.map((s) =>
              s.status === 'pending' || s.status === 'running' || s.status === 'awaiting_approval'
                ? {
                    ...s,
                    status: 'cancelled',
                    result: {
                      ok: false,
                      status: 'cancelled',
                      message: 'Cancelled by user.',
                    },
                  }
                : s,
            );
            return {
              ...msg,
              content: 'Task cancelled by user.',
              plan: { ...msg.plan, steps: updatedSteps },
            };
          }),
        };
      }),
    );
  }

  async function handleLogout() {
    clearUserScopedState();
    setAuthStatus('unauthenticated');
    await signOutUser();
  }

  miniCommandHandlerRef.current = (text) => {
    if (authStatus === 'authenticated' && typeof text === 'string' && text.trim()) {
      sendTextMessage(text.trim());
    }
  };

  miniTriggerHandlerRef.current = async () => {
    if (authStatus !== 'authenticated') {
      return;
    }
    const desktopApi = typeof window !== 'undefined' ? window.desktopAPI : null;
    if (!desktopApi || typeof desktopApi.startNativeVoiceCapture !== 'function') {
      setBackendNotice('Desktop voice capture bridge is unavailable.');
      return;
    }
    try {
      const captureRes = await desktopApi.startNativeVoiceCapture({
        locale: voiceLocale,
        model: voiceModel,
        engineMode: 'whisper',
      });
      if (!captureRes?.ok) {
        setBackendNotice(captureRes?.message || 'Voice capture failed.');
        return;
      }
      if (typeof captureRes.transcript === 'string' && captureRes.transcript.trim()) {
        const parsed = parseSpokenTranscript(captureRes.transcript, { wakeWordRequired: false });
        if (!parsed.ignored && parsed.commandText) {
          sendTextMessage(parsed.commandText);
        }
      }
    } catch (error) {
      setBackendNotice(error?.message || 'Voice capture failed.');
    }
  };

  if (authStatus === 'loading') {
    return (
      <div className="auth-loading">
        <AssistantCore status="Thinking" compact={false} />
        <p className="auth-loading__text">Verifying your ASTRIX session...</p>
      </div>
    );
  }

  if (authStatus !== 'authenticated') {
    return <AuthScreen sessionNotice={sessionNotice} />;
  }

  const latestAssistantMessage =
    [...(activeConversation?.messages || [])]
      .reverse()
      .find((item) => item.role !== 'user') || null;
  const bridgeInspection = inspectDesktopBridge();
  const hasDesktopBridge = bridgeInspection.bridgeReady;

  const settingsModalElement = (
    <SettingsModal
      isOpen={isSettingsOpen}
      userProfile={userProfile}
      devices={devices}
      assistantName={assistantName}
      status={status}
      reducedMotion={reducedMotion}
      permissions={permissions}
      preferredMode={preferredMode}
      wakeWordEnabled={wakeWordEnabled}
      voiceModel={voiceModel}
      voiceEngineStatus={voiceEngineStatus}
      backgroundSettings={backgroundSettings}
      shortcuts={shortcuts}
      onClose={() => setIsSettingsOpen(false)}
      onSaveProfile={handleSaveProfile}
      onRegisterCurrentDevice={registerCurrentDevice}
      onUnregisterDevice={handleUnregisterDevice}
      onChangeAssistantName={handleChangeAssistantName}
      onChangeStatus={(nextStatus) => {
        clearPendingTimers();
        setStatus(nextStatus);
      }}
      onToggleReducedMotion={handleToggleReducedMotion}
      onUpdatePermissions={handleUpdatePermissions}
      onChangePreferredMode={handleChangePreferredMode}
      onToggleWakeWord={handleToggleWakeWord}
      onChangeVoiceModel={handleChangeVoiceModel}
      onSetupWhisper={handleSetupWhisper}
      onUpdateBackgroundSettings={async (patch) => {
        const api = typeof window !== 'undefined' ? window.desktopAPI : null;
        if (!api || typeof api.updateBackgroundSettings !== 'function') return;
        const res = await api.updateBackgroundSettings(patch);
        if (res?.state) {
          setBackgroundSettings(res.state);
        }
      }}
      onSaveShortcuts={handleSaveShortcuts}
      onClearChat={handleClearChat}
      onLogout={handleLogout}
    />
  );

  if (activeMode === 'select') {
    return (
      <>
        <ModeSelectionScreen
          userProfile={userProfile}
          lastSelectedMode={preferredMode}
          shortcuts={shortcuts}
          reducedMotion={reducedMotion}
          onSelectMode={handleSelectInitialMode}
          onOpenSettings={() => setIsSettingsOpen(true)}
          onLogout={handleLogout}
        />
        {settingsModalElement}
      </>
    );
  }

  if (activeMode === 'voice') {
    return (
      <>
        <VoiceWorkspace
          assistantName={effectiveAssistantName}
          status={status}
          executionStage={executionStage}
          wakeWordEnabled={wakeWordEnabled}
          preferredLocale={voiceLocale}
          voiceModel={voiceModel}
          voiceEngineStatus={voiceEngineStatus}
          onChangeLocale={handleChangeVoiceLocale}
          onSetupWhisper={handleSetupWhisper}
          reducedMotion={reducedMotion}
          activeExecutionMessage={latestAssistantMessage}
          shortcuts={shortcuts}
          hasDesktopBridge={hasDesktopBridge}
          backendNotice={backendNotice}
          onExecuteInstruction={(cmd) => sendTextMessage(cmd)}
          onCancelExecution={handleCancelExecution}
          onApproveStep={handleApproveStep}
          onDenyStep={handleDenyStep}
          onPauseTask={handlePauseTask}
          onResumeTask={handleResumeTask}
          onCancelTask={handleCancelTask}
          onSwitchToChat={() => switchMode('chat')}
          floatingStateLabel={
            !backgroundSettings
              ? 'Visible'
              : !backgroundSettings.miniAssistantVisible
                ? 'Hidden'
                : backgroundSettings.minimized
                  ? 'Minimized'
                  : 'Visible'
          }
          onShowFloatingAssistant={
            hasDesktopBridge
              ? async () => {
                  const api = typeof window !== 'undefined' ? window.desktopAPI : null;
                  if (api && typeof api.showFloatingAssistant === 'function') {
                    const res = await api.showFloatingAssistant();
                    if (res?.state) {
                      setBackgroundSettings(res.state);
                    }
                  }
                }
              : null
          }
          keepOnScreen={backgroundSettings?.miniAlwaysOnTop !== false}
          onToggleKeepOnScreen={
            hasDesktopBridge
              ? async () => {
                  const api = typeof window !== 'undefined' ? window.desktopAPI : null;
                  if (api && typeof api.setMiniAlwaysOnTop === 'function') {
                    const next = backgroundSettings?.miniAlwaysOnTop === false;
                    const res = await api.setMiniAlwaysOnTop(next);
                    if (res) {
                      setBackgroundSettings(res);
                    }
                  }
                }
              : null
          }
          startWithWindows={Boolean(backgroundSettings?.autoStartAtLogin)}
          onToggleStartWithWindows={
            hasDesktopBridge
              ? async () => {
                  const api = typeof window !== 'undefined' ? window.desktopAPI : null;
                  if (api && typeof api.updateBackgroundSettings === 'function') {
                    const next = !backgroundSettings?.autoStartAtLogin;
                    const res = await api.updateBackgroundSettings({ autoStartAtLogin: next });
                    if (res) {
                      setBackgroundSettings(res);
                    }
                  }
                }
              : null
          }
          onBackToModeSelect={() => switchMode('select')}
          onOpenSettings={() => setIsSettingsOpen(true)}
          onLogout={handleLogout}
        />
        {settingsModalElement}
      </>
    );
  }

  return (
    <div className="app-shell">
      <div className="ambient-grid" aria-hidden="true" />

      <Sidebar
        assistantName={effectiveAssistantName}
        userProfile={userProfile}
        conversations={conversations}
        persistedTasks={persistedTasks}
        activeConversationId={activeConversation?.id}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={() => setIsSidebarCollapsed((prev) => !prev)}
        onNewConversation={handleNewConversation}
        onSelectConversation={handleSelectConversation}
        onDeleteConversation={handleDeleteConversation}
        onInspectPersistedTask={(task) => setInspectedTask(task)}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onLogout={handleLogout}
      />

      <div className="main-column">
        <TopBar
          conversationTitle={activeConversation?.title || 'Current Automation'}
          status={status}
          hasMessages={(activeConversation?.messages || []).length > 0}
          isSidebarCollapsed={isSidebarCollapsed}
          shortcuts={shortcuts}
          floatingStateLabel={
            !backgroundSettings
              ? 'Visible'
              : !backgroundSettings.miniAssistantVisible
                ? 'Hidden'
                : backgroundSettings.minimized
                  ? 'Minimized'
                  : 'Visible'
          }
          onShowFloatingAssistant={
            hasDesktopBridge
              ? async () => {
                  const api = typeof window !== 'undefined' ? window.desktopAPI : null;
                  if (api && typeof api.showFloatingAssistant === 'function') {
                    const res = await api.showFloatingAssistant();
                    if (res?.state) {
                      setBackgroundSettings(res.state);
                    }
                  }
                }
              : null
          }
          keepOnScreen={backgroundSettings?.miniAlwaysOnTop !== false}
          onToggleKeepOnScreen={
            hasDesktopBridge
              ? async () => {
                  const api = typeof window !== 'undefined' ? window.desktopAPI : null;
                  if (api && typeof api.setMiniAlwaysOnTop === 'function') {
                    const next = backgroundSettings?.miniAlwaysOnTop === false;
                    const res = await api.setMiniAlwaysOnTop(next);
                    if (res) {
                      setBackgroundSettings(res);
                    }
                  }
                }
              : null
          }
          startWithWindows={Boolean(backgroundSettings?.autoStartAtLogin)}
          onToggleStartWithWindows={
            hasDesktopBridge
              ? async () => {
                  const api = typeof window !== 'undefined' ? window.desktopAPI : null;
                  if (api && typeof api.updateBackgroundSettings === 'function') {
                    const next = !backgroundSettings?.autoStartAtLogin;
                    const res = await api.updateBackgroundSettings({ autoStartAtLogin: next });
                    if (res) {
                      setBackgroundSettings(res);
                    }
                  }
                }
              : null
          }
          onToggleSidebar={() => setIsSidebarCollapsed((prev) => !prev)}
          onSwitchToVoice={() => switchMode('voice')}
          onOpenModeSelect={() => switchMode('select')}
          onClearChat={handleClearChat}
          onOpenSettings={() => setIsSettingsOpen(true)}
        />

        {backendNotice && (
          <div className="backend-banner" role="status">
            <span>{backendNotice}</span>
            <button
              type="button"
              className="backend-banner__btn"
              onClick={async () => {
                const auth = getAuthClient();
                if (auth?.currentUser) {
                  await hydrateAuthenticatedUser(auth.currentUser);
                }
              }}
            >
              Reconnect Sync
            </button>
          </div>
        )}

        {!hasDesktopBridge && (
          <div className="backend-banner" role="status">
            Browser Preview Mode: Cloud UI and planning are active, while local Windows device
            execution requires the Electron desktop application.
          </div>
        )}

        <ChatArea
          assistantName={effectiveAssistantName}
          messages={activeConversation?.messages || []}
          status={status}
          inputValue={inputValue}
          reducedMotion={reducedMotion}
          shortcuts={shortcuts}
          onInputChange={setInputValue}
          onSendMessage={() => sendTextMessage(inputValue)}
          onSelectPrompt={(prompt) => sendTextMessage(prompt)}
          onApproveStep={handleApproveStep}
          onDenyStep={handleDenyStep}
          onPauseTask={handlePauseTask}
          onResumeTask={handleResumeTask}
          onCancelTask={handleCancelTask}
        />
      </div>

      {settingsModalElement}
      <TaskHistoryModal
        task={inspectedTask}
        isBusy={status === 'Thinking' || status === 'Responding'}
        onClose={() => setInspectedTask(null)}
        onRerunTask={handleRerunPersistedTask}
      />
    </div>
  );
}

export default App;
