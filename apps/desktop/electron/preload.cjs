const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld(
  'desktopAPI',
  Object.freeze({
    appName: 'ASTRIX',
    platform: process.platform,
    getBridgeStatus: () => ipcRenderer.invoke('assistant:bridge-status'),
    getDeviceIdentity: () => ipcRenderer.invoke('assistant:get-device-identity'),
    startGoogleSignIn: (clientId) => ipcRenderer.invoke('assistant:google-signin', { clientId }),
    authorizeSession: (idToken) =>
      ipcRenderer.invoke('assistant:authorize-session', {
        idToken: typeof idToken === 'string' ? idToken : '',
      }),
    clearSession: () => ipcRenderer.invoke('assistant:clear-session'),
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
