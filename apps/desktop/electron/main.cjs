const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const electron = require('electron');
const { resolveSharedFile } = require('./sharedLoader.cjs');
const { createActionResult, validateActionRequest } = require(resolveSharedFile('actions.cjs'));
const { executeDeviceAction } = require('./deviceAgent.cjs');
const { authorizeBackendRequest, requireUnlockedIpcSession } = require('./ipcSecurity.cjs');
const { startGooglePkceSignIn } = require('./oauthGoogle.cjs');
const { createSessionAuthManager } = require('./sessionAuth.cjs');
const { createShortcutManager } = require('./shortcutManager.cjs');
const { createRuntimePreferencesStore } = require('./runtimePreferences.cjs');
const { createTrayAndBackgroundManager } = require('./trayAndBackground.cjs');
const { createNativeVoiceManager } = require('./voiceCapture.cjs');
const { createWakeWordManager } = require('./wakeWordManager.cjs');
const { createActiveContextManager } = require('./context/activeContextManager.cjs');

process.on('uncaughtException', (error) => {
  console.error('[electron] Uncaught exception:', error);
});

process.on('unhandledRejection', (reason) => {
  console.error('[electron] Unhandled rejection:', reason);
});

if (typeof electron === 'string' || !electron.app || !electron.BrowserWindow) {
  console.error(
    '[electron] Electron APIs are unavailable (ELECTRON_RUN_AS_NODE may be set in the environment).',
  );
  process.exit(1);
}

const { app, BrowserWindow, globalShortcut, ipcMain, Menu, nativeImage, screen, session, shell, Tray } = electron;

console.log('[electron] Process starting...', {
  pid: process.pid,
  platform: process.platform,
  electronVersion: process.versions.electron,
  nodeVersion: process.versions.node,
  isPackaged: app.isPackaged,
  nodeEnv: process.env.NODE_ENV || 'unset',
});

const DEV_SERVER_URL = 'http://127.0.0.1:5173';
const DEV_SERVER_ORIGIN = new URL(DEV_SERVER_URL).origin;
const PROD_INDEX_PATH = path.resolve(__dirname, '..', 'dist', 'index.html');
const isDev = !app.isPackaged && process.env.NODE_ENV !== 'production';

function readDesktopPublicEnv() {
  const result = {
    apiBaseUrl: 'http://127.0.0.1:4000/api',
    firebaseProjectId: '',
    firebaseAuthDomain: '',
    googleOAuthClientId: '',
  };
  const envPath = path.resolve(__dirname, '..', '.env');
  if (!fs.existsSync(envPath)) {
    return result;
  }
  try {
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) {
        continue;
      }
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx === -1) {
        continue;
      }
      const key = trimmed.slice(0, eqIdx).trim();
      const rawVal = trimmed.slice(eqIdx + 1).trim();
      const val = rawVal.replace(/^["']|["']$/g, '');
      if (key === 'VITE_API_BASE_URL' && val) {
        result.apiBaseUrl = val;
      } else if (key === 'VITE_FIREBASE_PROJECT_ID' && val) {
        result.firebaseProjectId = val;
      } else if (key === 'VITE_FIREBASE_AUTH_DOMAIN' && val) {
        result.firebaseAuthDomain = val;
      } else if (key === 'VITE_GOOGLE_OAUTH_CLIENT_ID' && val) {
        result.googleOAuthClientId = val;
      }
    }
  } catch {
    // Use defaults if .env cannot be parsed
  }
  return result;
}

const desktopEnvConfig = readDesktopPublicEnv();
let configuredBackendOrigin = 'http://127.0.0.1:4000';
try {
  configuredBackendOrigin = new URL(desktopEnvConfig.apiBaseUrl).origin;
} catch {
  // Keep default loopback origin
}

const BACKEND_CONNECT_ORIGINS = Array.from(
  new Set([
    configuredBackendOrigin,
    'http://127.0.0.1:4000',
    'http://localhost:4000',
    'https://identitytoolkit.googleapis.com',
    'https://securetoken.googleapis.com',
    'https://www.googleapis.com',
  ]),
).join(' ');

const FIREBASE_AUTH_DOMAIN = (
  desktopEnvConfig.firebaseAuthDomain ||
  (desktopEnvConfig.firebaseProjectId && !desktopEnvConfig.firebaseProjectId.includes('your-')
    ? `${desktopEnvConfig.firebaseProjectId}.firebaseapp.com`
    : '')
).toLowerCase();

const FIREBASE_FRAME_SRC = FIREBASE_AUTH_DOMAIN
  ? `'self' https://${FIREBASE_AUTH_DOMAIN}`
  : "'self'";

const PROD_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: https://lh3.googleusercontent.com",
  "font-src 'self'",
  `frame-src ${FIREBASE_FRAME_SRC}`,
  `connect-src 'self' ${BACKEND_CONNECT_ORIGINS}`,
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join('; ');

const DEV_CSP = [
  `default-src 'self' ${DEV_SERVER_ORIGIN}`,
  `script-src 'self' 'unsafe-inline' ${DEV_SERVER_ORIGIN} https://apis.google.com`,
  `style-src 'self' 'unsafe-inline' ${DEV_SERVER_ORIGIN}`,
  `img-src 'self' data: ${DEV_SERVER_ORIGIN} https://lh3.googleusercontent.com`,
  `font-src 'self' ${DEV_SERVER_ORIGIN}`,
  `frame-src ${FIREBASE_FRAME_SRC} ${DEV_SERVER_ORIGIN}`,
  `connect-src 'self' ${DEV_SERVER_ORIGIN} ws://127.0.0.1:5173 ${BACKEND_CONNECT_ORIGINS}`,
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join('; ');

function configureAppPaths() {
  const appDataPath = app.getPath('appData');
  const userDataPath = path.join(appDataPath, 'Personal-AI-Assistant');
  const sessionDataPath = path.join(userDataPath, 'SessionData');
  const cachePath = path.join(userDataPath, 'Cache');

  fs.mkdirSync(userDataPath, { recursive: true });
  fs.mkdirSync(sessionDataPath, { recursive: true });

  app.setPath('userData', userDataPath);
  app.setPath('sessionData', sessionDataPath);

  try {
    app.getPath('cache');
    fs.mkdirSync(cachePath, { recursive: true });
    app.setPath('cache', cachePath);
  } catch (error) {
    console.log(
      '[electron] app.setPath("cache", ...) is not supported in this Electron version; using sessionData for cache:',
      error.message,
    );
  }

  console.log('[electron] Configured paths:', {
    userData: app.getPath('userData'),
    sessionData: app.getPath('sessionData'),
  });
}

const launchedInBackground = process.argv.includes('--background-launch');

configureAppPaths();

let mainWindow = null;

// Main-process session authorization gate: device IPC stays locked until a Firebase ID token
// is verified independently in Electron main, and resets automatically on logout or expiration.
const sessionAuth = createSessionAuthManager({
  expectedProjectId: desktopEnvConfig.firebaseProjectId,
  backendApiBaseUrl: desktopEnvConfig.apiBaseUrl,
});

const runtimePreferencesStore = createRuntimePreferencesStore({
  filePath: path.join(app.getPath('userData'), 'runtime-preferences.json'),
  appApi: app,
});

let backgroundManager = null;
let wakeWordManager = null;
let activeContextManager = null;

function syncWakeWordState() {
  if (!wakeWordManager) return;
  const prefs = runtimePreferencesStore.get();
  const shouldRun =
    sessionAuth.getSessionStatus().authenticated &&
    prefs.backgroundAssistantEnabled &&
    !prefs.miniAssistantMuted &&
    !prefs.miniAssistantPaused;
  if (shouldRun) {
    const res = wakeWordManager.start({ sensitivity: prefs.wakeSensitivity });
    backgroundManager?.updateRuntimeState({
      diag: {
        ...(backgroundManager.getSnapshot().diag || {}),
        wakeEngine: res?.ok ? 'RUNNING' : 'STOPPED',
        microphone: res?.ok ? 'ACTIVE' : 'INACTIVE',
      },
    });
  } else {
    wakeWordManager.stop();
    backgroundManager?.updateRuntimeState({
      diag: {
        ...(backgroundManager.getSnapshot().diag || {}),
        wakeEngine: 'STOPPED',
        microphone: 'INACTIVE',
        audioInput: 'NO AUDIO',
      },
    });
  }
}

function openMainWindowFromBackground() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow({ showOnReady: true });
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }
  mainWindow.focus();
}

function focusAndSendModeShortcut(mode) {
  openMainWindowFromBackground();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('assistant:mode-shortcut', {
      mode,
      source: 'global',
    });
  }
}

const shortcutManager = createShortcutManager({
  globalShortcutApi: globalShortcut,
  onTriggerMode: focusAndSendModeShortcut,
});
const nativeVoiceManager = createNativeVoiceManager({
  winRtCacheDir: path.join(app.getPath('userData'), 'voice-bin'),
  onPhaseChange: (phase) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('assistant:voice-phase', { phase });
    }
    backgroundManager?.updateRuntimeState({ phase: phase || 'standby' });
  },
  onInterim: (text) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('assistant:voice-interim', { text });
    }
  },
  onAudioLevel: (level) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('assistant:voice-audio', { level });
    }
  },
  onMicStatus: (mic) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('assistant:voice-mic', mic);
    }
  },
});

async function triggerMiniVoiceCapture(source = 'mini') {
  if (!sessionAuth.getSessionStatus().authenticated) {
    openMainWindowFromBackground();
    return { ok: false, reason: 'session_locked' };
  }
  if (runtimePreferencesStore.get().miniAssistantMuted) {
    backgroundManager?.updateRuntimeState({
      phase: 'muted',
      statusText: 'Mic Muted',
      lastResponse: 'Microphone is muted. Unmute to speak.',
    });
    return { ok: false, reason: 'mic_muted' };
  }

  wakeWordManager?.stop();
  const curDiag = backgroundManager?.getSnapshot()?.diag || {};
  backgroundManager?.updateRuntimeState({
    phase: 'listening',
    statusText: 'Listening...',
    lastResponse: 'Listening for your voice command...',
    diag: { ...curDiag, commandCapture: 'ACTIVE', whisper: 'LISTENING', wakeEngine: 'STOPPED' },
  });

  try {
    const captureRes = await nativeVoiceManager.startCapture({
      locale: 'auto',
      model: 'base.en',
      engineMode: 'whisper',
    });

    if (!captureRes?.ok) {
      const errMsg = captureRes?.message || 'Voice capture failed.';
      backgroundManager?.updateRuntimeState({
        phase: 'error',
        statusText: 'Mic Error',
        lastResponse: errMsg,
        diag: {
          ...(backgroundManager?.getSnapshot()?.diag || {}),
          commandCapture: 'INACTIVE',
          whisper: 'ERROR',
          wakeWord: 'WAITING',
        },
      });
      return captureRes;
    }

    const transcript = typeof captureRes.transcript === 'string' ? captureRes.transcript.trim() : '';
    if (!transcript) {
      backgroundManager?.updateRuntimeState({
        phase: 'standby',
        statusText: 'No speech detected',
        lastResponse: 'No speech detected. Ready.',
        diag: {
          ...(backgroundManager?.getSnapshot()?.diag || {}),
          commandCapture: 'INACTIVE',
          whisper: 'READY',
          wakeWord: 'WAITING',
        },
      });
      return { ok: true, transcript: '' };
    }

    backgroundManager?.updateRuntimeState({
      phase: 'executing',
      statusText: 'Running command...',
      lastResponse: `Heard: "${transcript}"`,
      diag: {
        ...(backgroundManager?.getSnapshot()?.diag || {}),
        commandCapture: 'INACTIVE',
        whisper: 'READY',
        taskEngine: 'EXECUTING',
      },
    });

    if (!mainWindow || mainWindow.isDestroyed()) {
      createMainWindow({ showOnReady: false });
    }
    mainWindow?.webContents.send('assistant:mini-command', { text: transcript, source });
    return { ok: true, transcript };
  } catch (error) {
    const msg = error?.message || 'Voice capture failed.';
    backgroundManager?.updateRuntimeState({
      phase: 'error',
      statusText: 'Capture Error',
      lastResponse: msg,
      diag: {
        ...(backgroundManager?.getSnapshot()?.diag || {}),
        commandCapture: 'INACTIVE',
        whisper: 'ERROR',
        wakeWord: 'WAITING',
      },
    });
    return { ok: false, message: msg };
  } finally {
    syncWakeWordState();
  }
}

backgroundManager = createTrayAndBackgroundManager({
  app,
  BrowserWindow,
  Menu,
  Tray,
  nativeImage,
  screen,
  iconPath: resolveWindowIconPath(),
  miniPreloadPath: path.join(__dirname, 'miniPreload.cjs'),
  miniHtmlPath: path.join(__dirname, 'mini', 'mini.html'),
  preferencesStore: runtimePreferencesStore,
  getMainWindow: () => mainWindow,
  isSessionUnlocked: () => sessionAuth.getSessionStatus().authenticated,
  onOpenMainWindow: () => openMainWindowFromBackground(),
  onTriggerListen: () => {
    void triggerMiniVoiceCapture('mini');
  },
  onTogglePause: () => {
    const cur = runtimePreferencesStore.get();
    backgroundManager.applyPreferenceUpdates({ miniAssistantPaused: !cur.miniAssistantPaused });
  },
  onToggleMute: () => {
    const cur = runtimePreferencesStore.get();
    const nextMuted = !cur.miniAssistantMuted;
    if (nextMuted) {
      nativeVoiceManager.cancelActiveCapture();
    }
    backgroundManager.applyPreferenceUpdates({ miniAssistantMuted: nextMuted });
  },
  onExitRequested: () => {
    activeContextManager?.stop();
    wakeWordManager?.stop();
    nativeVoiceManager.dispose();
    shortcutManager.unregisterAll();
  },
  onPreferencesChanged: () => {
    syncWakeWordState();
  },
});

wakeWordManager = createWakeWordManager({
  winRtCacheDir: path.join(app.getPath('userData'), 'voice-bin'),
  onDiag: (evt) => {
    const curDiag = backgroundManager?.getSnapshot()?.diag || {};
    if (evt.type === 'wake_mic') {
      backgroundManager?.updateRuntimeState({
        diag: { ...curDiag, microphone: evt.ok ? 'ACTIVE' : 'INACTIVE', wakeEngine: 'RUNNING' },
      });
    } else if (evt.type === 'diag') {
      backgroundManager?.updateRuntimeState({
        diag: {
          ...curDiag,
          wakeEngine: 'RUNNING',
          audioInput: evt.audioReceiving ? 'RECEIVING' : 'NO AUDIO',
        },
      });
    }
  },
  onError: (evt) => {
    const curDiag = backgroundManager?.getSnapshot()?.diag || {};
    backgroundManager?.updateRuntimeState({
      phase: 'error',
      statusText: evt.message || evt.error || 'Wake engine error',
      diag: { ...curDiag, wakeEngine: 'STOPPED', microphone: 'INACTIVE' },
    });
  },
  onWakeDetected: () => {
    void triggerMiniVoiceCapture('wake_word');
  },
});

activeContextManager = createActiveContextManager({
  cacheDir: path.join(app.getPath('userData'), 'voice-bin'),
  onContextChanged: (ctx) => {
    backgroundManager?.updateRuntimeState({
      activeApplication: ctx.activeApplication || 'Desktop',
      windowTitle: ctx.windowTitle || '',
    });
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('assistant:context-changed', ctx);
    }
  },
});

const actionStatusLog = [];

function recordActionStatus({ requestId, actionId, classification, status }) {
  actionStatusLog.push({
    requestId: requestId || 'untracked',
    actionId,
    permissionCategory: classification?.permissionCategory || 'unknown',
    riskLevel: classification?.riskLevel || 'unknown',
    status,
    timestamp: new Date().toISOString(),
  });
  if (actionStatusLog.length > 200) {
    actionStatusLog.shift();
  }
}

function isAuthorizedSender(event) {
  return Boolean(
    mainWindow &&
      event.sender === mainWindow.webContents &&
      event.senderFrame === mainWindow.webContents.mainFrame,
  );
}

function isAllowedNavigation(navigationUrl) {
  try {
    const parsed = new URL(navigationUrl);
    if (isDev) {
      return parsed.origin === DEV_SERVER_ORIGIN;
    }
    if (parsed.protocol !== 'file:') {
      return false;
    }
    return path.resolve(fileURLToPath(parsed)) === PROD_INDEX_PATH;
  } catch {
    return false;
  }
}

function isAllowedAuthPopupUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (FIREBASE_AUTH_DOMAIN && host === FIREBASE_AUTH_DOMAIN && parsed.pathname.startsWith('/__/auth/')) {
      return true;
    }
    return host === 'accounts.google.com';
  } catch {
    return false;
  }
}

function isAllowedAuthPopupNavigation(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return (
      (FIREBASE_AUTH_DOMAIN && host === FIREBASE_AUTH_DOMAIN) ||
      host === 'accounts.google.com' ||
      host === 'accounts.youtube.com' ||
      host.endsWith('.google.com') ||
      host.endsWith('.googleapis.com') ||
      host.endsWith('.gstatic.com') ||
      host.endsWith('.firebaseapp.com')
    );
  } catch {
    return false;
  }
}

function configureSecurityPolicies() {
  const activeCsp = isDev ? DEV_CSP : PROD_CSP;

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const isFileUrl = typeof details.url === 'string' && details.url.startsWith('file://');
    const isDevUrl = isDev && typeof details.url === 'string' && details.url.startsWith(DEV_SERVER_ORIGIN);

    if (!isFileUrl && !isDevUrl) {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }

    const responseHeaders = { ...details.responseHeaders };
    responseHeaders['Content-Security-Policy'] = [isFileUrl ? PROD_CSP : activeCsp];
    callback({ responseHeaders });
  });

  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const requestUrl = details?.requestingUrl || webContents.getURL();
    if (
      permission === 'media' &&
      mainWindow &&
      webContents === mainWindow.webContents &&
      isAllowedNavigation(requestUrl)
    ) {
      callback(true);
      return;
    }
    console.warn('[electron] Denied renderer permission request:', permission);
    callback(false);
  });

  session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    if (permission === 'media' && mainWindow && webContents === mainWindow.webContents) {
      if (!requestingOrigin || requestingOrigin === 'null') {
        return !isDev;
      }
      return isAllowedNavigation(requestingOrigin);
    }
    return false;
  });
}

function getOrCreateDeviceIdentity() {
  const identityPath = path.join(app.getPath('userData'), 'device-identity.json');
  try {
    if (fs.existsSync(identityPath)) {
      const parsed = JSON.parse(fs.readFileSync(identityPath, 'utf8'));
      if (parsed && typeof parsed.deviceId === 'string' && parsed.deviceId.trim()) {
        return {
          deviceId: parsed.deviceId.trim(),
          deviceName: os.hostname() || parsed.deviceName || 'Windows PC',
          platform: process.platform,
        };
      }
    }
  } catch {
    // Regenerate clean device identity if file is unreadable
  }

  const identity = {
    deviceId: `win-${crypto.randomUUID()}`,
    deviceName: os.hostname() || 'Windows PC',
    platform: process.platform,
  };
  try {
    fs.writeFileSync(identityPath, JSON.stringify(identity, null, 2), 'utf8');
  } catch {
    // Ignore disk write failure and return ephemeral identity
  }
  return identity;
}

function registerIpcHandlers() {
  ipcMain.handle('assistant:bridge-status', (event) => {
    if (!isAuthorizedSender(event)) {
      throw new Error('Unauthorized IPC sender.');
    }
    const sessionStatus = sessionAuth.getSessionStatus();
    return {
      ok: true,
      bridgeReady: true,
      appVersion: typeof app.getVersion === 'function' ? app.getVersion() : '0.1.0',
      platform: process.platform,
      sessionAuthorized: sessionStatus.authenticated,
      uid: sessionStatus.uid,
      permissions: sessionAuth.getPermissions(),
    };
  });

  ipcMain.handle('assistant:get-device-identity', (event) => {
    const auth = requireUnlockedIpcSession(isAuthorizedSender(event), sessionAuth);
    if (!auth.ok) {
      throw new Error(auth.reason);
    }
    return getOrCreateDeviceIdentity();
  });

  ipcMain.handle('assistant:google-signin', async (event, payload) => {
    if (!isAuthorizedSender(event)) {
      return { ok: false, error: 'Unauthorized IPC sender.' };
    }
    const requestedClientId =
      payload && typeof payload.clientId === 'string' && payload.clientId.trim()
        ? payload.clientId.trim()
        : desktopEnvConfig.googleOAuthClientId;

    try {
      const result = await startGooglePkceSignIn({ clientId: requestedClientId, shell });
      return {
        ok: true,
        idToken: result?.idToken || '',
      };
    } catch (error) {
      return {
        ok: false,
        error: error?.message || 'Google Sign-In failed.',
      };
    }
  });

  ipcMain.handle('assistant:authorize-session', async (event, payload) => {
    if (!isAuthorizedSender(event)) {
      throw new Error('Unauthorized IPC sender.');
    }
    const idToken = payload && typeof payload.idToken === 'string' ? payload.idToken : '';
    const authRes = await sessionAuth.authorizeWithIdToken(idToken);
    if (authRes?.authenticated) {
      backgroundManager?.createOrShowMiniWindow();
    }
    backgroundManager?.broadcastState();
    syncWakeWordState();
    return authRes;
  });

  ipcMain.handle('assistant:clear-session', (event) => {
    if (!isAuthorizedSender(event)) {
      throw new Error('Unauthorized IPC sender.');
    }
    nativeVoiceManager.cancelActiveCapture();
    const clearRes = sessionAuth.clearSession();
    backgroundManager?.broadcastState();
    syncWakeWordState();
    return clearRes;
  });

  ipcMain.handle('assistant:get-background-settings', (event) => {
    const auth = requireUnlockedIpcSession(isAuthorizedSender(event), sessionAuth);
    if (!auth.ok) {
      throw new Error(auth.reason);
    }
    return backgroundManager.getSnapshot();
  });

  ipcMain.handle('assistant:set-mini-always-on-top', (event, payload) => {
    const auth = requireUnlockedIpcSession(isAuthorizedSender(event), sessionAuth);
    if (!auth.ok) {
      throw new Error(auth.reason);
    }
    return backgroundManager.setMiniAlwaysOnTop(Boolean(payload?.enabled));
  });

  ipcMain.handle('assistant:get-active-context', (event) => {
    const auth = requireUnlockedIpcSession(isAuthorizedSender(event), sessionAuth);
    if (!auth.ok) {
      throw new Error(auth.reason);
    }
    return activeContextManager.getSnapshot();
  });

  ipcMain.handle('assistant:show-floating-assistant', (event) => {
    const auth = requireUnlockedIpcSession(isAuthorizedSender(event), sessionAuth);
    if (!auth.ok) {
      return { ok: false, error: auth.reason };
    }
    return backgroundManager.restoreFloatingAssistant();
  });

  ipcMain.handle('assistant:update-background-settings', (event, rawPatch) => {
    const auth = requireUnlockedIpcSession(isAuthorizedSender(event), sessionAuth);
    if (!auth.ok) {
      return { ok: false, error: auth.reason };
    }
    if (!rawPatch || typeof rawPatch !== 'object' || Array.isArray(rawPatch)) {
      return { ok: false, error: 'Background settings payload must be a plain object.' };
    }
    if (rawPatch.miniAssistantMuted === true) {
      nativeVoiceManager.cancelActiveCapture();
    }
    return backgroundManager.applyPreferenceUpdates(rawPatch);
  });

  ipcMain.handle('assistant:mini-get-state', (event) => {
    if (!backgroundManager?.isMiniSender(event)) {
      throw new Error('Unauthorized mini-assistant IPC sender.');
    }
    return backgroundManager.getSnapshot();
  });

  ipcMain.handle('assistant:mini-open-main', (event) => {
    if (!backgroundManager?.isMiniSender(event)) {
      return { ok: false };
    }
    openMainWindowFromBackground();
    return { ok: true };
  });

  ipcMain.handle('assistant:mini-toggle-pause', (event) => {
    if (!backgroundManager?.isMiniSender(event)) {
      return { ok: false };
    }
    const cur = runtimePreferencesStore.get();
    return backgroundManager.applyPreferenceUpdates({ miniAssistantPaused: !cur.miniAssistantPaused });
  });

  ipcMain.handle('assistant:mini-toggle-mute', (event) => {
    if (!backgroundManager?.isMiniSender(event)) {
      return { ok: false };
    }
    const cur = runtimePreferencesStore.get();
    const nextMuted = !cur.miniAssistantMuted;
    if (nextMuted) {
      nativeVoiceManager.cancelActiveCapture();
    }
    return backgroundManager.applyPreferenceUpdates({ miniAssistantMuted: nextMuted });
  });

  ipcMain.handle('assistant:mini-trigger-listen', (event) => {
    if (!backgroundManager?.isMiniSender(event)) {
      return { ok: false };
    }
    return triggerMiniVoiceCapture('mini');
  });

  ipcMain.handle('assistant:mini-submit-command', (event, payload) => {
    if (!backgroundManager?.isMiniSender(event)) {
      return { ok: false };
    }
    const text = typeof payload?.text === 'string' ? payload.text.trim() : '';
    if (!text) {
      return { ok: false, reason: 'empty_command' };
    }
    if (!sessionAuth.getSessionStatus().authenticated) {
      openMainWindowFromBackground();
      return { ok: false, reason: 'session_locked' };
    }
    if (!mainWindow || mainWindow.isDestroyed()) {
      createMainWindow({ showOnReady: false });
    }
    backgroundManager.updateRuntimeState({
      phase: 'executing',
      statusText: 'Running command...',
      lastResponse: `Running: "${text}"`,
    });
    mainWindow?.webContents.send('assistant:mini-command', { text, source: 'mini' });
    return { ok: true };
  });

  ipcMain.handle('assistant:mini-hide', (event) => {
    if (!backgroundManager?.isMiniSender(event)) {
      return { ok: false };
    }
    return backgroundManager.applyPreferenceUpdates({ miniAssistantVisible: false });
  });

  ipcMain.handle('assistant:mini-set-expanded', (event, expanded) => {
    if (!backgroundManager?.isMiniSender(event)) {
      return { ok: false };
    }
    return backgroundManager.setExpanded(Boolean(expanded));
  });

  ipcMain.handle('assistant:mini-set-minimized', (event, minimized) => {
    if (!backgroundManager?.isMiniSender(event)) {
      return { ok: false };
    }
    return backgroundManager.setMinimized(Boolean(minimized));
  });

  ipcMain.handle('assistant:mini-set-size-preset', (event, preset) => {
    if (!backgroundManager?.isMiniSender(event)) {
      return { ok: false };
    }
    return backgroundManager.setSizePreset(String(preset || 'medium'));
  });

  ipcMain.handle('assistant:mini-resize-start', (event) => {
    if (!backgroundManager?.isMiniSender(event)) {
      return { ok: false };
    }
    return backgroundManager.startResize();
  });

  ipcMain.handle('assistant:mini-resize-move', (event) => {
    if (!backgroundManager?.isMiniSender(event)) {
      return { ok: false };
    }
    return backgroundManager.updateResize();
  });

  ipcMain.handle('assistant:mini-resize-end', (event) => {
    if (!backgroundManager?.isMiniSender(event)) {
      return { ok: false };
    }
    return backgroundManager.endResize();
  });

  ipcMain.handle('assistant:mini-drag-start', (event) => {
    if (!backgroundManager?.isMiniSender(event)) {
      return { ok: false };
    }
    return backgroundManager.startDrag();
  });

  ipcMain.handle('assistant:mini-drag-move', (event) => {
    if (!backgroundManager?.isMiniSender(event)) {
      return { ok: false };
    }
    return backgroundManager.updateDrag();
  });

  ipcMain.handle('assistant:mini-drag-end', (event) => {
    if (!backgroundManager?.isMiniSender(event)) {
      return { ok: false };
    }
    return backgroundManager.endDrag();
  });

  ipcMain.handle('assistant:mini-move-by', (event, payload) => {
    if (!backgroundManager?.isMiniSender(event)) {
      return { ok: false };
    }
    return backgroundManager.moveBy(payload?.dx || 0, payload?.dy || 0);
  });

  ipcMain.handle('assistant:mini-exit', (event) => {
    if (!backgroundManager?.isMiniSender(event)) {
      return { ok: false };
    }
    backgroundManager.exitApplication();
    return { ok: true };
  });

  ipcMain.handle('assistant:native-voice-capture', async (event, payload) => {
    if (!isAuthorizedSender(event)) {
      return {
        ok: false,
        status: 'rejected',
        transcript: '',
        errorCode: 'unauthorized_sender',
        message: 'Unauthorized IPC sender.',
      };
    }
    const sessionCheck = sessionAuth.requireAuthorizedSession();
    if (!sessionCheck.authorized) {
      return {
        ok: false,
        status: 'rejected',
        transcript: '',
        errorCode: 'session_locked',
        message: sessionCheck.reason,
      };
    }
    if (runtimePreferencesStore.get().miniAssistantMuted) {
      return {
        ok: false,
        status: 'rejected',
        transcript: '',
        errorCode: 'not-allowed',
        message: 'Microphone is muted in ASTRIX background controls. Unmute to speak.',
      };
    }
    const locale = payload && typeof payload.locale === 'string' ? payload.locale : 'auto';
    const model = payload && typeof payload.model === 'string' ? payload.model : 'base.en';
    const engineMode =
      payload && typeof payload.engineMode === 'string' ? payload.engineMode : 'whisper';
    wakeWordManager?.stop();
    activeContextManager?.pause();
    try {
      return await nativeVoiceManager.startCapture({ locale, model, engineMode });
    } finally {
      activeContextManager?.resume();
      syncWakeWordState();
    }
  });

  ipcMain.handle('assistant:native-voice-finish', (event) => {
    if (!isAuthorizedSender(event)) {
      return { ok: false, finished: false };
    }
    const sessionCheck = sessionAuth.requireAuthorizedSession();
    if (!sessionCheck.authorized) {
      return { ok: false, finished: false };
    }
    return nativeVoiceManager.finishActiveCapture();
  });

  ipcMain.handle('assistant:native-voice-cancel', (event) => {
    if (!isAuthorizedSender(event)) {
      return { ok: false, cancelled: false };
    }
    return nativeVoiceManager.cancelActiveCapture();
  });

  ipcMain.handle('assistant:voice-status', (event, payload) => {
    if (!isAuthorizedSender(event)) {
      return { ok: false, whisperReadyOffline: false, sapiFallbackAvailable: false };
    }
    const sessionCheck = sessionAuth.requireAuthorizedSession();
    if (!sessionCheck.authorized) {
      return { ok: false, whisperReadyOffline: false, sapiFallbackAvailable: false };
    }
    const model = payload && typeof payload.model === 'string' ? payload.model : 'base.en';
    return nativeVoiceManager.getVoiceEngineStatus({ model });
  });

  ipcMain.handle('assistant:voice-setup', async (event, payload) => {
    if (!isAuthorizedSender(event)) {
      return { ok: false, errorCode: 'unauthorized_sender', message: 'Unauthorized IPC sender.' };
    }
    const sessionCheck = sessionAuth.requireAuthorizedSession();
    if (!sessionCheck.authorized) {
      return { ok: false, errorCode: 'session_locked', message: sessionCheck.reason };
    }
    const model = payload && typeof payload.model === 'string' ? payload.model : 'base.en';
    return nativeVoiceManager.setupWhisperEngine({ model });
  });

  ipcMain.handle('assistant:check-mic', (event) => {
    if (!isAuthorizedSender(event)) {
      return { ok: false, available: false, name: '', volume: -1, muted: false };
    }
    const sessionCheck = sessionAuth.requireAuthorizedSession();
    if (!sessionCheck.authorized) {
      return { ok: false, available: false, name: '', volume: -1, muted: false };
    }
    return nativeVoiceManager.checkMicrophoneStatus();
  });

  ipcMain.handle('assistant:boost-mic', (event, payload) => {
    if (!isAuthorizedSender(event)) {
      return { ok: false, available: false, name: '', volume: -1, muted: false };
    }
    const sessionCheck = sessionAuth.requireAuthorizedSession();
    if (!sessionCheck.authorized) {
      return { ok: false, available: false, name: '', volume: -1, muted: false };
    }
    const target = payload && typeof payload.targetVolume === 'number' ? payload.targetVolume : 85;
    return nativeVoiceManager.boostMicrophoneVolume(target);
  });

  ipcMain.handle('assistant:open-sound-settings', async (event) => {
    if (!isAuthorizedSender(event)) {
      return { ok: false, error: 'Unauthorized IPC sender.' };
    }
    const sessionCheck = sessionAuth.requireAuthorizedSession();
    if (!sessionCheck.authorized) {
      return { ok: false, error: sessionCheck.reason };
    }
    if (process.platform !== 'win32') {
      return { ok: false, error: 'Windows Sound Settings are only available on Windows.' };
    }
    try {
      await shell.openExternal('ms-settings:sound');
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error?.message || 'Unable to open Windows Sound Settings.' };
    }
  });

  ipcMain.handle('assistant:open-speech-settings', async (event) => {
    if (!isAuthorizedSender(event)) {
      return { ok: false, error: 'Unauthorized IPC sender.' };
    }
    const sessionCheck = sessionAuth.requireAuthorizedSession();
    if (!sessionCheck.authorized) {
      return { ok: false, error: sessionCheck.reason };
    }
    if (process.platform !== 'win32') {
      return { ok: false, error: 'Windows Speech Settings are only available on Windows.' };
    }
    try {
      await shell.openExternal('ms-settings:privacy-speech');
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error?.message || 'Unable to open Windows Speech Settings.' };
    }
  });

  ipcMain.handle('assistant:get-shortcuts', (event) => {
    const auth = requireUnlockedIpcSession(isAuthorizedSender(event), sessionAuth);
    if (!auth.ok) {
      throw new Error(auth.reason);
    }
    return shortcutManager.getShortcuts();
  });

  ipcMain.handle('assistant:update-shortcuts', (event, rawShortcuts) => {
    const auth = requireUnlockedIpcSession(isAuthorizedSender(event), sessionAuth);
    if (!auth.ok) {
      return { ok: false, error: auth.reason };
    }
    if (!rawShortcuts || typeof rawShortcuts !== 'object' || Array.isArray(rawShortcuts)) {
      return { ok: false, error: 'Shortcuts payload must be a plain object.' };
    }
    return shortcutManager.applyShortcuts(rawShortcuts);
  });

  ipcMain.handle('assistant:get-permissions', (event) => {
    const auth = requireUnlockedIpcSession(isAuthorizedSender(event), sessionAuth);
    if (!auth.ok) {
      throw new Error(auth.reason);
    }
    return sessionAuth.getPermissions();
  });

  ipcMain.handle('assistant:update-permissions', (event, rawPermissions) => {
    if (!isAuthorizedSender(event)) {
      throw new Error('Unauthorized IPC sender.');
    }
    return sessionAuth.updatePermissions(rawPermissions);
  });

  ipcMain.handle('assistant:backend-request', async (event, payload) => {
    const check = authorizeBackendRequest({
      senderAuthorized: isAuthorizedSender(event),
      payload,
      sessionAuth,
    });
    if (!check.allowed) {
      return check.response;
    }

    const base = desktopEnvConfig.apiBaseUrl.replace(/\/+$/, '');
    const headers = { 'Content-Type': 'application/json' };
    if (check.token) {
      headers.Authorization = `Bearer ${check.token}`;
    }

    try {
      const response = await fetch(`${base}${check.rawPath}`, {
        method: check.method,
        headers,
        body: payload.body !== undefined && check.method !== 'GET' ? JSON.stringify(payload.body) : undefined,
      });
      let json = null;
      try {
        json = await response.json();
      } catch {
        json = null;
      }
      return { ok: response.ok, status: response.status, networkError: false, json };
    } catch (error) {
      return {
        ok: false,
        status: 0,
        networkError: true,
        message: error?.message || 'Failed to fetch',
      };
    }
  });

  ipcMain.handle('assistant:execute-action', async (event, rawPayload) => {
    if (!isAuthorizedSender(event)) {
      return createActionResult({
        ok: false,
        status: 'rejected',
        message: 'Unauthorized IPC sender.',
      });
    }

    const sessionCheck = sessionAuth.requireAuthorizedSession();
    if (!sessionCheck.authorized) {
      return createActionResult({
        ok: false,
        actionId:
          rawPayload && typeof rawPayload.actionId === 'string' ? rawPayload.actionId : 'unknown',
        requestId:
          rawPayload && typeof rawPayload.requestId === 'string' ? rawPayload.requestId : '',
        status: 'rejected',
        message: sessionCheck.reason,
      });
    }

    if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
      return createActionResult({
        ok: false,
        status: 'rejected',
        message: 'IPC action payload must be a plain object.',
      });
    }

    const sanitizedRequest = {
      requestId: typeof rawPayload.requestId === 'string' ? rawPayload.requestId : '',
      actionId: rawPayload.actionId,
      params: rawPayload.params,
      userApproved: rawPayload.userApproved === true,
    };

    const validation = validateActionRequest(sanitizedRequest);
    if (!validation.valid) {
      return createActionResult({
        ok: false,
        actionId:
          typeof sanitizedRequest.actionId === 'string' ? sanitizedRequest.actionId : 'unknown',
        requestId: sanitizedRequest.requestId,
        status: 'rejected',
        message: validation.error,
      });
    }

    const { classification, request } = validation;
    if (classification.requiresConfirmation && sanitizedRequest.userApproved) {
      if (!request.requestId) {
        return createActionResult({
          ok: false,
          actionId: request.actionId,
          requestId: '',
          status: 'rejected',
          message: 'Sensitive actions require a unique per-action requestId.',
        });
      }
      if (sessionAuth.consumedApprovalRequestIds.has(request.requestId)) {
        return createActionResult({
          ok: false,
          actionId: request.actionId,
          requestId: request.requestId,
          status: 'rejected',
          message:
            'Confirmation replay rejected. Each financial, auth, or high-impact action requires a fresh approval.',
        });
      }
      sessionAuth.consumedApprovalRequestIds.add(request.requestId);
    }

    const result = await executeDeviceAction(
      {
        ...request,
        userApproved: sanitizedRequest.userApproved,
      },
      {
        app,
        shell,
        permissionPolicy: sessionAuth.getPermissions(),
      },
    );

    recordActionStatus({
      requestId: request.requestId,
      actionId: request.actionId,
      classification,
      status: result.status,
    });

    return result;
  });
}

function resolveWindowIconPath() {
  const candidates = [
    path.resolve(__dirname, '..', 'build', 'icon.png'),
    path.resolve(__dirname, '..', 'dist', 'astrix-logo.png'),
    path.resolve(__dirname, '..', 'public', 'astrix-logo.png'),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || candidates[0];
}

function createMainWindow({ showOnReady = true } = {}) {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    backgroundColor: '#f8fafc',
    title: 'ASTRIX — AI Device Automation',
    icon: resolveWindowIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  console.log('[electron] BrowserWindow created:', {
    id: window.id,
    target: isDev ? DEV_SERVER_URL : 'dist/index.html',
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isDev && isAllowedAuthPopupUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          parent: window,
          modal: false,
          autoHideMenuBar: true,
          backgroundColor: '#ffffff',
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webSecurity: true,
          },
        },
      };
    }
    return { action: 'deny' };
  });

  window.webContents.on('did-create-window', (childWindow) => {
    childWindow.setMenuBarVisibility(false);
    const baseUa = childWindow.webContents.getUserAgent();
    const cleanChromeUa = baseUa
      .replace(/\s*Electron\/[^\s]+/gi, '')
      .replace(/\s*desktop\/[^\s]+/gi, '');
    childWindow.webContents.setUserAgent(cleanChromeUa);

    childWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    childWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());
    childWindow.webContents.on('will-navigate', (event, targetUrl) => {
      if (!isAllowedAuthPopupNavigation(targetUrl)) {
        console.warn('[electron] Blocked unexpected auth popup navigation:', targetUrl);
        event.preventDefault();
      }
    });
  });

  window.webContents.on('will-attach-webview', (event) => {
    console.warn('[electron] Blocked webview attachment.');
    event.preventDefault();
  });

  window.webContents.on('will-navigate', (event, navigationUrl) => {
    if (!isAllowedNavigation(navigationUrl)) {
      console.warn('[electron] Blocked unexpected navigation:', navigationUrl);
      event.preventDefault();
    }
  });

  window.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      console.error('[electron] did-fail-load:', {
        errorCode,
        errorDescription,
        validatedURL,
        isMainFrame,
      });
    },
  );

  window.webContents.on('render-process-gone', (_event, details) => {
    console.error('[electron] render-process-gone:', details);
  });

  window.once('ready-to-show', () => {
    console.log('[electron] Window ready-to-show');
    if (showOnReady) {
      window.show();
    }
  });

  window.on('close', (event) => {
    if (backgroundManager?.shouldHideMainWindowOnClose()) {
      console.log('[electron] Hiding main window to background tray');
      event.preventDefault();
      window.hide();
      backgroundManager.createOrShowMiniWindow();
    }
  });

  window.on('closed', () => {
    console.log('[electron] Main window closed');
    if (mainWindow === window) {
      mainWindow = null;
    }
  });

  if (isDev) {
    window.loadURL(DEV_SERVER_URL).catch((error) => {
      console.error('[electron] Failed to load dev URL:', error);
    });
  } else {
    window.loadFile(PROD_INDEX_PATH).catch((error) => {
      console.error('[electron] Failed to load production index.html:', error);
    });
  }

  mainWindow = window;
  return window;
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
console.log('[electron] requestSingleInstanceLock:', gotSingleInstanceLock);

if (!gotSingleInstanceLock) {
  console.warn('[electron] Another instance holds the single-instance lock; quitting.');
  app.exit(0);
} else {
  app.on('second-instance', (_event, commandLine = []) => {
    console.log('[electron] second-instance event received');
    if (Array.isArray(commandLine) && commandLine.includes('--background-launch')) {
      backgroundManager?.createOrShowMiniWindow();
      return;
    }
    openMainWindowFromBackground();
  });

  app.whenReady().then(() => {
    console.log('[electron] app.whenReady() resolved');

    if (process.platform === 'win32') {
      app.setAppUserModelId('com.astrix.desktop');
    }

    configureSecurityPolicies();
    registerIpcHandlers();
    shortcutManager.applyShortcuts();
    createMainWindow({ showOnReady: !launchedInBackground });
    backgroundManager.ensureTray();
    backgroundManager.createOrShowMiniWindow();
    activeContextManager.start();
    setTimeout(() => {
      nativeVoiceManager.warmUpEngine().catch(() => {});
    }, 1200);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow({ showOnReady: true });
      } else {
        openMainWindowFromBackground();
      }
    });
  });

  app.on('before-quit', () => {
    backgroundManager?.markQuitting();
  });

  app.on('will-quit', () => {
    backgroundManager?.dispose();
    nativeVoiceManager.dispose();
    shortcutManager.unregisterAll();
  });

  app.on('window-all-closed', () => {
    console.log('[electron] window-all-closed');
    if (backgroundManager?.shouldHideMainWindowOnClose()) {
      return;
    }
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
