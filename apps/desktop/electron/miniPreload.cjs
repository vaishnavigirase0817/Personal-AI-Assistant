const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld(
  'miniAssistantAPI',
  Object.freeze({
    getState: () => ipcRenderer.invoke('assistant:mini-get-state'),
    openMainWindow: () => ipcRenderer.invoke('assistant:mini-open-main'),
    togglePause: () => ipcRenderer.invoke('assistant:mini-toggle-pause'),
    toggleMute: () => ipcRenderer.invoke('assistant:mini-toggle-mute'),
    triggerListen: () => ipcRenderer.invoke('assistant:mini-trigger-listen'),
    submitCommand: (text) => ipcRenderer.invoke('assistant:mini-submit-command', { text: typeof text === 'string' ? text : '' }),
    hideMiniWindow: () => ipcRenderer.invoke('assistant:mini-hide'),
    setExpanded: (expanded) => ipcRenderer.invoke('assistant:mini-set-expanded', Boolean(expanded)),
    setMinimized: (minimized) => ipcRenderer.invoke('assistant:mini-set-minimized', Boolean(minimized)),
    setSizePreset: (preset) => ipcRenderer.invoke('assistant:mini-set-size-preset', String(preset || 'medium')),
    startResize: () => ipcRenderer.invoke('assistant:mini-resize-start'),
    updateResize: () => ipcRenderer.invoke('assistant:mini-resize-move'),
    endResize: () => ipcRenderer.invoke('assistant:mini-resize-end'),
    startDrag: () => ipcRenderer.invoke('assistant:mini-drag-start'),
    updateDrag: () => ipcRenderer.invoke('assistant:mini-drag-move'),
    endDrag: () => ipcRenderer.invoke('assistant:mini-drag-end'),
    moveBy: (dx, dy) => ipcRenderer.invoke('assistant:mini-move-by', { dx: Number(dx) || 0, dy: Number(dy) || 0 }),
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
