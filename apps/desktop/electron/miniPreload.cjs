const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld(
  'miniAssistantAPI',
  Object.freeze({
    getState: () => ipcRenderer.invoke('assistant:mini-get-state'),
    openMainWindow: () => ipcRenderer.invoke('assistant:mini-open-main'),
    togglePause: () => ipcRenderer.invoke('assistant:mini-toggle-pause'),
    toggleMute: () => ipcRenderer.invoke('assistant:mini-toggle-mute'),
    triggerListen: () => ipcRenderer.invoke('assistant:mini-trigger-listen'),
    hideMiniWindow: () => ipcRenderer.invoke('assistant:mini-hide'),
    exitApp: () => ipcRenderer.invoke('assistant:mini-exit'),
    onStateChange: (callback) => {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('assistant:mini-state', listener);
      return () => ipcRenderer.removeListener('assistant:mini-state', listener);
    },
  }),
);
