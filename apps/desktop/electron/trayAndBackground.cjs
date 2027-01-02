const { MINI_SIZE_PRESETS, clampBoundsToWorkArea, sanitizeMiniSize } = require('./runtimePreferences.cjs');

const MINI_MINIMIZED_SIZE = 54;
const MINI_EXPANDED_EXTRA_HEIGHT = 226;
const MINI_WINDOW_WIDTH = MINI_SIZE_PRESETS.medium.width;
const MINI_WINDOW_HEIGHT = MINI_SIZE_PRESETS.medium.height;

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
    expanded: false,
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

  function getTargetMiniDimensions() {
    const prefs = preferencesStore.get();
    if (prefs.miniMinimized) {
      return { width: MINI_MINIMIZED_SIZE, height: MINI_MINIMIZED_SIZE };
    }
    const base =
      prefs.miniSizePreset === 'custom'
        ? sanitizeMiniSize(prefs.miniCustomSize)
        : MINI_SIZE_PRESETS[prefs.miniSizePreset] || MINI_SIZE_PRESETS.medium;
    return {
      width: base.width,
      height: liveState.expanded ? base.height + MINI_EXPANDED_EXTRA_HEIGHT : base.height,
    };
  }

  function applyCurrentMiniBounds() {
    if (!miniWindow || miniWindow.isDestroyed() || !screen) return;
    const { width, height } = getTargetMiniDimensions();
    const [curX, curY] = miniWindow.getPosition();
    const disp = screen.getDisplayNearestPoint({ x: curX, y: curY });
    const clamped = clampBoundsToWorkArea({ x: curX, y: curY }, disp?.workArea, { width, height });
    miniWindow.setBounds({ x: clamped.x, y: clamped.y, width, height });
  }

  function getSnapshot() {
    const prefs = preferencesStore.get();
    const locked = !isSessionUnlocked();
    return {
      phase: liveState.phase || 'standby',
      statusText: liveState.statusText || 'Background Ready',
      activeApplication: liveState.activeApplication || 'Desktop',
      windowTitle: liveState.windowTitle || '',
      lastResponse: liveState.lastResponse || '',
      expanded: Boolean(liveState.expanded),
      minimized: Boolean(prefs.miniMinimized),
      sizePreset: prefs.miniSizePreset || 'medium',
      customSize: prefs.miniCustomSize || MINI_SIZE_PRESETS.medium,
      diag: liveState.diag || {},
      paused: prefs.miniAssistantPaused,
      muted: prefs.miniAssistantMuted,
      locked,
      wakeEngineStage: 'sherpa_onnx_stage3b',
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

    const { width: initW, height: initH } = getTargetMiniDimensions();
    const primaryDisplay = screen.getPrimaryDisplay();
    const workArea = primaryDisplay?.workArea || { x: 0, y: 0, width: 1440, height: 900 };
    const safeBounds = clampBoundsToWorkArea(prefs.miniWindowBounds, workArea, {
      width: initW,
      height: initH,
    });

    miniWindow = new BrowserWindow({
      width: initW,
      height: initH,
      x: safeBounds.x,
      y: safeBounds.y,
      frame: false,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: prefs.miniAlwaysOnTop !== false,
      show: false,
      transparent: true,
      title: 'ASTRIX Floating Assistant',
      icon: iconPath,
      webPreferences: {
        preload: miniPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    const applyAlwaysOnTopState = () => {
      if (!miniWindow || miniWindow.isDestroyed()) return;
      const keepOnTop = preferencesStore.get().miniAlwaysOnTop !== false;
      try {
        miniWindow.setAlwaysOnTop(keepOnTop, 'screen-saver');
      } catch {
        miniWindow.setAlwaysOnTop(keepOnTop);
      }
      if (typeof miniWindow.setVisibleOnAllWorkspaces === 'function') {
        try {
          miniWindow.setVisibleOnAllWorkspaces(keepOnTop, { visibleOnFullScreen: true });
        } catch {
          // Ignore workspace API errors on unsupported platforms
        }
      }
    };

    const logMiniDiag = (eventName) => {
      if (!miniWindow || miniWindow.isDestroyed()) return;
      try {
        console.log(`[miniWindow:${eventName}]`, {
          visible: miniWindow.isVisible(),
          minimized: miniWindow.isMinimized(),
          alwaysOnTop: miniWindow.isAlwaysOnTop(),
          bounds: miniWindow.getBounds(),
        });
      } catch {
        // Ignore diagnostic logging errors
      }
    };

    applyAlwaysOnTopState();
    logMiniDiag('created');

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
      const [w, h] = miniWindow.getSize();
      const disp = screen.getDisplayNearestPoint({ x, y });
      const clamped = clampBoundsToWorkArea({ x, y }, disp?.workArea, {
        width: w,
        height: h,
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
      applyAlwaysOnTopState();
      if (typeof miniWindow.showInactive === 'function') {
        miniWindow.showInactive();
      } else {
        miniWindow.show();
      }
      logMiniDiag('ready-to-show');
      broadcastState();
    });

    miniWindow.on('show', () => {
      applyAlwaysOnTopState();
      logMiniDiag('show');
    });
    miniWindow.on('hide', () => logMiniDiag('hide'));
    miniWindow.on('minimize', () => logMiniDiag('minimize'));
    miniWindow.on('restore', () => {
      applyAlwaysOnTopState();
      logMiniDiag('restore');
    });
    miniWindow.on('focus', () => logMiniDiag('focus'));

    miniWindow.on('closed', () => {
      console.log('[miniWindow:closed]');
      miniWindow = null;
    });

    miniWindow.on('blur', () => {
      logMiniDiag('blur');
      if (liveState.expanded) {
        setExpanded(false);
      }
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
        label: prefs.miniAssistantVisible && !prefs.miniMinimized ? 'Hide Mini Assistant' : 'Show Floating Assistant',
        click: () =>
          prefs.miniAssistantVisible && !prefs.miniMinimized
            ? applyPreferenceUpdates({ miniAssistantVisible: false })
            : restoreFloatingAssistant(),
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

  function setExpanded(expanded) {
    const nextExpanded = Boolean(expanded);
    liveState = { ...liveState, expanded: nextExpanded };
    applyCurrentMiniBounds();
    broadcastState();
    return { ok: true, expanded: nextExpanded };
  }

  function restoreFloatingAssistant() {
    preferencesStore.update({ miniAssistantVisible: true, miniMinimized: false });
    const win = createOrShowMiniWindow();
    if (win && !win.isDestroyed()) {
      applyCurrentMiniBounds();
      win.show();
      win.focus();
    }
    broadcastState();
    return { ok: true, state: getSnapshot() };
  }

  function setMinimized(minimized) {
    const nextMin = Boolean(minimized);
    if (nextMin) {
      liveState = { ...liveState, expanded: false };
    }
    preferencesStore.update({ miniMinimized: nextMin });
    applyCurrentMiniBounds();
    broadcastState();
    return { ok: true, minimized: nextMin };
  }

  function setSizePreset(preset) {
    if (!MINI_SIZE_PRESETS[preset]) {
      return { ok: false, error: 'Invalid size preset.' };
    }
    preferencesStore.update({
      miniMinimized: false,
      miniSizePreset: preset,
      miniCustomSize: { ...MINI_SIZE_PRESETS[preset] },
    });
    applyCurrentMiniBounds();
    broadcastState();
    return { ok: true, sizePreset: preset };
  }

  let resizeOrigin = null;

  function startResize() {
    if (!miniWindow || miniWindow.isDestroyed() || !screen) return { ok: false };
    const cursor = screen.getCursorScreenPoint();
    const [w, h] = miniWindow.getSize();
    resizeOrigin = { cursorX: cursor.x, cursorY: cursor.y, width: w, height: h };
    return { ok: true };
  }

  function updateResize() {
    if (!miniWindow || miniWindow.isDestroyed() || !screen || !resizeOrigin) return { ok: false };
    const cursor = screen.getCursorScreenPoint();
    const nextW = Math.min(540, Math.max(250, resizeOrigin.width + (cursor.x - resizeOrigin.cursorX)));
    const extraH = liveState.expanded ? MINI_EXPANDED_EXTRA_HEIGHT : 0;
    const baseH = Math.min(140, Math.max(58, resizeOrigin.height - extraH + (cursor.y - resizeOrigin.cursorY)));
    const [winX, winY] = miniWindow.getPosition();
    const disp = screen.getDisplayNearestPoint({ x: winX, y: winY });
    const clamped = clampBoundsToWorkArea({ x: winX, y: winY }, disp?.workArea, {
      width: nextW,
      height: baseH + extraH,
    });
    miniWindow.setBounds({ x: clamped.x, y: clamped.y, width: nextW, height: baseH + extraH });
    return { ok: true, width: nextW, height: baseH };
  }

  function endResize() {
    resizeOrigin = null;
    if (!miniWindow || miniWindow.isDestroyed()) return { ok: false };
    const [w, h] = miniWindow.getSize();
    const extraH = liveState.expanded ? MINI_EXPANDED_EXTRA_HEIGHT : 0;
    const customSize = sanitizeMiniSize({ width: w, height: h - extraH });
    preferencesStore.update({ miniSizePreset: 'custom', miniCustomSize: customSize });
    broadcastState();
    return { ok: true, customSize };
  }

  let dragOffset = null;

  function startDrag() {
    if (!miniWindow || miniWindow.isDestroyed() || !screen) return { ok: false };
    const cursor = screen.getCursorScreenPoint();
    const [winX, winY] = miniWindow.getPosition();
    dragOffset = { dx: cursor.x - winX, dy: cursor.y - winY };
    return { ok: true };
  }

  function updateDrag() {
    if (!miniWindow || miniWindow.isDestroyed() || !screen || !dragOffset) return { ok: false };
    const cursor = screen.getCursorScreenPoint();
    const [curW, curH] = miniWindow.getSize();
    const targetX = cursor.x - dragOffset.dx;
    const targetY = cursor.y - dragOffset.dy;
    const disp = screen.getDisplayNearestPoint(cursor);
    const clamped = clampBoundsToWorkArea({ x: targetX, y: targetY }, disp?.workArea, {
      width: curW,
      height: curH,
    });
    miniWindow.setPosition(clamped.x, clamped.y);
    return { ok: true, bounds: clamped };
  }

  function endDrag() {
    dragOffset = null;
    if (!miniWindow || miniWindow.isDestroyed() || !screen) return { ok: false };
    const [x, y] = miniWindow.getPosition();
    const [curW, curH] = miniWindow.getSize();
    const disp = screen.getDisplayNearestPoint({ x, y });
    const clamped = clampBoundsToWorkArea({ x, y }, disp?.workArea, { width: curW, height: curH });
    preferencesStore.update({ miniWindowBounds: clamped });
    return { ok: true, bounds: clamped };
  }

  function moveBy(dx, dy) {
    if (!miniWindow || miniWindow.isDestroyed()) return { ok: false };
    const [curX, curY] = miniWindow.getPosition();
    const [curW, curH] = miniWindow.getSize();
    const targetX = curX + Math.round(dx);
    const targetY = curY + Math.round(dy);
    const disp = screen.getDisplayNearestPoint({ x: targetX, y: targetY });
    const clamped = clampBoundsToWorkArea({ x: targetX, y: targetY }, disp?.workArea, {
      width: curW,
      height: curH,
    });
    miniWindow.setPosition(clamped.x, clamped.y);
    preferencesStore.update({ miniWindowBounds: clamped });
    return { ok: true, bounds: clamped };
  }

  return {
    ensureTray,
    createOrShowMiniWindow,
    restoreFloatingAssistant,
    hideMiniWindow,
    setExpanded,
    setMinimized,
    setSizePreset,
    startResize,
    updateResize,
    endResize,
    startDrag,
    updateDrag,
    endDrag,
    moveBy,
    applyPreferenceUpdates,
    setMiniAlwaysOnTop: (enabled) => {
      const next = Boolean(enabled);
      preferencesStore.update({ miniAlwaysOnTop: next });
      if (miniWindow && !miniWindow.isDestroyed()) {
        try {
          miniWindow.setAlwaysOnTop(next, 'screen-saver');
        } catch {
          miniWindow.setAlwaysOnTop(next);
        }
      }
      broadcastState();
      return getSnapshot();
    },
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
