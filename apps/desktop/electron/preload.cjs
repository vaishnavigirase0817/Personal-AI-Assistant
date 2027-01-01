const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld(
  'desktopAPI',
  Object.freeze({
    appName: 'ASTRIX',
    platform: process.platform,
    getBridgeStatus: () => ipcRenderer.invoke('assistant:bridge-status'),
    getDeviceIdentity: () => ipcRenderer.invoke('assistant:get-device-identity'),
    setMiniAlwaysOnTop: (enabled) =>
      ipcRenderer.invoke('assistant:set-mini-always-on-top', { enabled: Boolean(enabled) }),
    startGoogleSignIn: (clientId) => ipcRenderer.invoke('assistant:google-signin', { clientId }),
    authorizeSession: (idToken) =>
      ipcRenderer.invoke('assistant:authorize-session', {
        idToken: typeof idToken === 'string' ? idToken : '',
      }),
    clearSession: () => ipcRenderer.invoke('assistant:clear-session'),
    startNativeVoiceCapture: (options) =>
      ipcRenderer.invoke('assistant:native-voice-capture', {
        locale: options && typeof options.locale === 'string' ? options.locale : 'auto',
        model: options && typeof options.model === 'string' ? options.model : 'base.en',
        engineMode:
          options && typeof options.engineMode === 'string' ? options.engineMode : 'whisper',
      }),
    finishNativeVoiceCapture: () => ipcRenderer.invoke('assistant:native-voice-finish'),
    cancelNativeVoiceCapture: () => ipcRenderer.invoke('assistant:native-voice-cancel'),
    getVoiceEngineStatus: (options) =>
      ipcRenderer.invoke('assistant:voice-status', {
        model: options && typeof options.model === 'string' ? options.model : 'base.en',
      }),
    setupWhisperEngine: (options) =>
      ipcRenderer.invoke('assistant:voice-setup', {
        model: options && typeof options.model === 'string' ? options.model : 'base.en',
      }),
    checkMicrophoneStatus: () => ipcRenderer.invoke('assistant:check-mic'),
    boostMicrophoneVolume: (targetVolume = 85) =>
      ipcRenderer.invoke('assistant:boost-mic', {
        targetVolume: typeof targetVolume === 'number' ? targetVolume : 85,
      }),
    openSoundSettings: () => ipcRenderer.invoke('assistant:open-sound-settings'),
    onNativeVoicePhase: (callback) => {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('assistant:voice-phase', listener);
      return () => ipcRenderer.removeListener('assistant:voice-phase', listener);
    },
    onNativeVoiceInterim: (callback) => {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('assistant:voice-interim', listener);
      return () => ipcRenderer.removeListener('assistant:voice-interim', listener);
    },
    onNativeVoiceAudio: (callback) => {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('assistant:voice-audio', listener);
      return () => ipcRenderer.removeListener('assistant:voice-audio', listener);
    },
    onNativeVoiceMic: (callback) => {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('assistant:voice-mic', listener);
      return () => ipcRenderer.removeListener('assistant:voice-mic', listener);
    },
    getBackgroundSettings: () => ipcRenderer.invoke('assistant:get-background-settings'),
    getActiveContext: () => ipcRenderer.invoke('assistant:get-active-context'),
    onContextChanged: (callback) => {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('assistant:context-changed', listener);
      return () => ipcRenderer.removeListener('assistant:context-changed', listener);
    },
    showFloatingAssistant: () => ipcRenderer.invoke('assistant:show-floating-assistant'),
    updateBackgroundSettings: (patch) => {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        return Promise.reject(new Error('Background settings payload must be a plain object.'));
      }
      return ipcRenderer.invoke('assistant:update-background-settings', patch);
    },
    onBackgroundStateChange: (callback) => {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('assistant:background-state', listener);
      return () => ipcRenderer.removeListener('assistant:background-state', listener);
    },
    onTriggerListenFromMini: (callback) => {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('assistant:trigger-listen-from-mini', listener);
      return () => ipcRenderer.removeListener('assistant:trigger-listen-from-mini', listener);
    },
    onMiniCommand: (callback) => {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('assistant:mini-command', listener);
      return () => ipcRenderer.removeListener('assistant:mini-command', listener);
    },
    openSpeechPrivacySettings: () => ipcRenderer.invoke('assistant:open-speech-settings'),
    getShortcuts: () => ipcRenderer.invoke('assistant:get-shortcuts'),
    updateShortcuts: (shortcuts) => {
      if (!shortcuts || typeof shortcuts !== 'object' || Array.isArray(shortcuts)) {
        return Promise.reject(new Error('Shortcuts payload must be a plain object.'));
      }
      return ipcRenderer.invoke('assistant:update-shortcuts', {
        globalVoice: typeof shortcuts.globalVoice === 'string' ? shortcuts.globalVoice : '',
        globalChat: typeof shortcuts.globalChat === 'string' ? shortcuts.globalChat : '',
      });
    },
    onModeShortcut: (callback) => {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('assistant:mode-shortcut', listener);
      return () => ipcRenderer.removeListener('assistant:mode-shortcut', listener);
    },
    getPermissions: () => ipcRenderer.invoke('assistant:get-permissions'),
    updatePermissions: (permissions) => {
      if (!permissions || typeof permissions !== 'object' || Array.isArray(permissions)) {
        return Promise.reject(new Error('Permissions payload must be a plain object.'));
      }
      return ipcRenderer.invoke('assistant:update-permissions', {
        allowSafeActions: Boolean(permissions.allowSafeActions),
        allowWorkspaceFiles: Boolean(permissions.allowWorkspaceFiles),
      });
    },
    backendRequest: (payload) => {
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return Promise.resolve({ ok: false, status: 400, networkError: false, json: null });
      }
      return ipcRenderer.invoke('assistant:backend-request', {
        method: typeof payload.method === 'string' ? payload.method : 'GET',
        pathSuffix: typeof payload.pathSuffix === 'string' ? payload.pathSuffix : '/health',
        token: typeof payload.token === 'string' ? payload.token : '',
        body: payload.body,
      });
    },
    executeAction: (payload) => {
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return Promise.resolve({
          ok: false,
          actionId: 'unknown',
          requestId: '',
          status: 'rejected',
          message: 'Action payload must be a plain object.',
          details: null,
          timestamp: new Date().toISOString(),
        });
      }

      return ipcRenderer.invoke('assistant:execute-action', {
        requestId: typeof payload.requestId === 'string' ? payload.requestId : '',
        actionId: payload.actionId,
        params: payload.params,
        userApproved: payload.userApproved === true,
      });
    },
  }),
);
