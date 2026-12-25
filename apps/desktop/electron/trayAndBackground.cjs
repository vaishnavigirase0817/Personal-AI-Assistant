const { clampBoundsToWorkArea } = require('./runtimePreferences.cjs');

const MINI_WINDOW_WIDTH = 324;
const MINI_WINDOW_HEIGHT = 70;

function createTrayAndBackgroundManager({
  app,
  BrowserWindow,
  Menu,
  Tray,
  nativeImage,
  screen,
  iconPath,
  miniPreloadPath,
  miniHtmlPath,
  preferencesStore,
  getMainWindow,
  isSessionUnlocked = () => false,
  onOpenMainWindow = () => {},
  onTriggerListen = () => {},
  onTogglePause = () => {},
  onToggleMute = () => {},
  onPreferencesChanged = () => {},
  onExitRequested = () => {},
} = {}) {
  let tray = null;
  let miniWindow = null;
  let isQuitting = false;
  let cachedIconDataUrl = '';
  let liveState = {
    phase: 'standby',
    statusText: 'Background Ready',
  };

  function resolveIconDataUrl() {
    if (cachedIconDataUrl) {
      return cachedIconDataUrl;
    }
    if (!nativeImage || !iconPath) {
      return '';
    }
    try {
      const img = nativeImage.createFromPath(iconPath);
      if (!img.isEmpty()) {
        cachedIconDataUrl = img.resize({ width: 32, height: 32 }).toDataURL();
      }
    } catch {
      cachedIconDataUrl = '';
    }
    return cachedIconDataUrl;
  }

  function getSnapshot() {
    const prefs = preferencesStore.get();
    const locked = !isSessionUnlocked();
    return {
      phase: liveState.phase || 'standby',
      statusText: liveState.statusText || 'Background Ready',
      paused: prefs.miniAssistantPaused,
      muted: prefs.miniAssistantMuted,
      locked,
      wakeEngineStage: 'manual_whisper_stage2',
      backgroundAssistantEnabled: prefs.backgroundAssistantEnabled,
      autoStartAtLogin: prefs.autoStartAtLogin,
      miniAssistantVisible: prefs.miniAssistantVisible,
      wakeSensitivity: prefs.wakeSensitivity,
      wakeListenTimeoutMs: prefs.wakeListenTimeoutMs,
      iconDataUrl: resolveIconDataUrl(),
    };
  }

  function broadcastState() {
    const snapshot = getSnapshot();
    if (miniWindow && !miniWindow.isDestroyed()) {
      miniWindow.webContents.send('assistant:mini-state', snapshot);
    }
    const mainWin = getMainWindow?.();
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.send('assistant:background-state', snapshot);
    }
    refreshTrayMenu();
  }

  function updateRuntimeState(partial = {}) {
    liveState = { ...liveState, ...partial };
    broadcastState();
  }

  function createOrShowMiniWindow() {
    const prefs = preferencesStore.get();
    if (!prefs.miniAssistantVisible) {
      return null;
    }
    if (miniWindow && !miniWindow.isDestroyed()) {
      if (!miniWindow.isVisible()) {
        if (typeof miniWindow.showInactive === 'function') {
          miniWindow.showInactive();
        } else {
          miniWindow.show();
        }
      }
      return miniWindow;
    }
    if (!BrowserWindow || !screen) {
      return null;
    }

    const primaryDisplay = screen.getPrimaryDisplay();
    const workArea = primaryDisplay?.workArea || { x: 0, y: 0, width: 1440, height: 900 };
    const safeBounds = clampBoundsToWorkArea(prefs.miniWindowBounds, workArea, {
      width: MINI_WINDOW_WIDTH,
      height: MINI_WINDOW_HEIGHT,
    });

    miniWindow = new BrowserWindow({
      width: MINI_WINDOW_WIDTH,
      height: MINI_WINDOW_HEIGHT,
      x: safeBounds.x,
      y: safeBounds.y,
      frame: false,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      backgroundColor: '#f8fafc',
      title: 'ASTRIX Mini Assistant',
      icon: iconPath,
      webPreferences: {
        preload: miniPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    try {
      miniWindow.setAlwaysOnTop(true, 'floating');
    } catch {
      miniWindow.setAlwaysOnTop(true);
    }

    miniWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    miniWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());
    miniWindow.webContents.on('will-navigate', (event, navUrl) => {
      if (!String(navUrl || '').endsWith('/mini.html')) {
        event.preventDefault();
      }
    });

    let moveSaveTimer = null;
    const persistMiniPosition = () => {
      if (!miniWindow || miniWindow.isDestroyed()) return;
      const [x, y] = miniWindow.getPosition();
      const disp = screen.getDisplayNearestPoint({ x, y });
      const clamped = clampBoundsToWorkArea({ x, y }, disp?.workArea, {
        width: MINI_WINDOW_WIDTH,
        height: MINI_WINDOW_HEIGHT,
      });
      preferencesStore.update({ miniWindowBounds: clamped });
    };

    miniWindow.on('moved', () => {
      if (moveSaveTimer) {
        clearTimeout(moveSaveTimer);
        moveSaveTimer = null;
      }
      persistMiniPosition();
    });
    miniWindow.on('move', () => {
      if (moveSaveTimer) {
        clearTimeout(moveSaveTimer);
      }
      moveSaveTimer = setTimeout(() => {
        moveSaveTimer = null;
        persistMiniPosition();
      }, 120);
    });

    miniWindow.once('ready-to-show', () => {
      if (!miniWindow || miniWindow.isDestroyed()) return;
      if (typeof miniWindow.showInactive === 'function') {
        miniWindow.showInactive();
      } else {
        miniWindow.show();
      }
      broadcastState();
    });

    miniWindow.on('closed', () => {
      miniWindow = null;
    });

    miniWindow.loadFile(miniHtmlPath).catch(() => {});
    return miniWindow;
  }

  function hideMiniWindow() {
    if (miniWindow && !miniWindow.isDestroyed()) {
      miniWindow.hide();
    }
  }

  function applyPreferenceUpdates(patch = {}) {
    const res = preferencesStore.update(patch);
    if (res.preferences.miniAssistantVisible) {
      createOrShowMiniWindow();
    } else {
      hideMiniWindow();
    }
    onPreferencesChanged(res.preferences);
    broadcastState();
    return { ok: true, ...res, state: getSnapshot() };
  }

  function refreshTrayMenu() {
    if (!tray || tray.isDestroyed() || !Menu) {
      return;
    }
    const prefs = preferencesStore.get();
    const contextMenu = Menu.buildFromTemplate([
      {
        label: 'Open ASTRIX',
        click: () => onOpenMainWindow(),
      },
      {
        label: prefs.miniAssistantVisible ? 'Hide Mini Assistant' : 'Show Mini Assistant',
        click: () => applyPreferenceUpdates({ miniAssistantVisible: !prefs.miniAssistantVisible }),
      },
      { type: 'separator' },
      {
        label: 'Speak Voice Command',
        click: () => onTriggerListen(),
      },
      {
        label: prefs.miniAssistantPaused ? 'Resume Listening' : 'Pause Listening',
        click: () => onTogglePause(),
      },
      {
        label: prefs.miniAssistantMuted ? 'Unmute Microphone' : 'Mute Microphone',
        click: () => onToggleMute(),
      },
      { type: 'separator' },
      {
        label: 'Keep Running in Background When Closed',
        type: 'checkbox',
        checked: Boolean(prefs.backgroundAssistantEnabled),
        click: (menuItem) =>
          applyPreferenceUpdates({ backgroundAssistantEnabled: Boolean(menuItem.checked) }),
      },
      {
        label: 'Start ASTRIX at Windows Sign-in',
        type: 'checkbox',
        checked: Boolean(prefs.autoStartAtLogin),
        click: (menuItem) =>
          applyPreferenceUpdates({ autoStartAtLogin: Boolean(menuItem.checked) }),
      },
      { type: 'separator' },
      {
        label: 'Exit ASTRIX Completely',
        click: () => exitApplication(),
      },
    ]);
    tray.setContextMenu(contextMenu);
    tray.setToolTip(
      prefs.miniAssistantMuted
        ? 'ASTRIX (Microphone Muted)'
        : prefs.miniAssistantPaused
          ? 'ASTRIX (Listening Paused)'
          : 'ASTRIX — Background Assistant',
    );
  }

  function ensureTray() {
    if (tray || !Tray || !nativeImage) {
      return tray;
    }
    let trayIcon = nativeImage.createEmpty();
    if (iconPath) {
      try {
        trayIcon = nativeImage.createFromPath(iconPath);
      } catch {
        trayIcon = nativeImage.createEmpty();
      }
    }
    tray = new Tray(trayIcon);
    tray.on('click', () => onOpenMainWindow());
    tray.on('double-click', () => onOpenMainWindow());
    refreshTrayMenu();
    return tray;
  }

  function shouldHideMainWindowOnClose() {
    if (isQuitting) {
      return false;
    }
    const prefs = preferencesStore.get();
    return Boolean(prefs.backgroundAssistantEnabled);
  }

  function exitApplication() {
    isQuitting = true;
    onExitRequested();
    if (miniWindow && !miniWindow.isDestroyed()) {
      miniWindow.destroy();
      miniWindow = null;
    }
    if (tray && !tray.isDestroyed()) {
      tray.destroy();
      tray = null;
    }
    app?.quit();
  }

  function isMiniSender(event) {
    return Boolean(
      miniWindow &&
        !miniWindow.isDestroyed() &&
        event.sender === miniWindow.webContents &&
        event.senderFrame === miniWindow.webContents.mainFrame,
    );
  }

  function dispose() {
    if (miniWindow && !miniWindow.isDestroyed()) {
      miniWindow.destroy();
      miniWindow = null;
    }
    if (tray && !tray.isDestroyed()) {
      tray.destroy();
      tray = null;
    }
  }

  return {
    ensureTray,
    createOrShowMiniWindow,
    hideMiniWindow,
    applyPreferenceUpdates,
    updateRuntimeState,
    broadcastState,
    getSnapshot,
    shouldHideMainWindowOnClose,
    isMiniSender,
    exitApplication,
    dispose,
    markQuitting: () => {
      isQuitting = true;
    },
    isQuitting: () => isQuitting,
    getMiniWindow: () => miniWindow,
  };
}

module.exports = {
  MINI_WINDOW_WIDTH,
  MINI_WINDOW_HEIGHT,
  createTrayAndBackgroundManager,
};
