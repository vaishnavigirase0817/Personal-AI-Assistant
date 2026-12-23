const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld(
  'desktopAPI',
  Object.freeze({
    appName: 'Personal AI Assistant',
    platform: process.platform,
    getDeviceIdentity: () => ipcRenderer.invoke('assistant:get-device-identity'),
    startGoogleSignIn: (clientId) => ipcRenderer.invoke('assistant:google-signin', { clientId }),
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
