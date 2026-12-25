import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const {
  DEFAULT_RUNTIME_PREFERENCES,
  applyOsAutoStartSetting,
  buildLoginItemArgs,
  clampBoundsToWorkArea,
  createRuntimePreferencesStore,
  sanitizeRuntimePreferences,
} = require('../electron/runtimePreferences.cjs');
const {
  MINI_WINDOW_HEIGHT,
  MINI_WINDOW_WIDTH,
  createTrayAndBackgroundManager,
} = require('../electron/trayAndBackground.cjs');

describe('Stage 2 Background Lifecycle, Auto-Start & Floating Mini Assistant', () => {
  it('persists runtime preferences cleanly, keeps auto-start opt-in by default, and clamps mini bounds', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'astrix-s2-prefs-'));
    const prefsFile = path.join(tmpDir, 'runtime-preferences.json');

    try {
      const loginCalls = [];
      const mockApp = {
        getLoginItemSettings: () => ({ openAtLogin: false }),
        setLoginItemSettings: (cfg) => loginCalls.push(cfg),
      };

      const store = createRuntimePreferencesStore({
        filePath: prefsFile,
        appApi: mockApp,
        platform: 'win32',
        isDefaultApp: false,
      });

      assert.equal(store.get().backgroundAssistantEnabled, true);
      assert.equal(store.get().autoStartAtLogin, false);
      assert.equal(store.get().miniAssistantVisible, true);
      assert.equal(loginCalls.length, 0);

      // Enable opt-in Windows sign-in startup
      const upd = store.update({
        autoStartAtLogin: true,
        miniAssistantPaused: true,
        miniAssistantMuted: true,
        miniWindowBounds: { x: 180, y: 90 },
      });
      assert.equal(upd.autoStartResult.ok, true);
      assert.equal(loginCalls.length, 1);
      assert.deepEqual(loginCalls[0], {
        openAtLogin: true,
        args: ['--background-launch'],
      });

      // Reload from disk to verify persistence after restart
      const reloaded = createRuntimePreferencesStore({
        filePath: prefsFile,
        appApi: { getLoginItemSettings: () => ({ openAtLogin: true }), setLoginItemSettings: () => {} },
        platform: 'win32',
        isDefaultApp: false,
      });
      assert.equal(reloaded.get().autoStartAtLogin, true);
      assert.equal(reloaded.get().miniAssistantPaused, true);
      assert.equal(reloaded.get().miniAssistantMuted, true);
      assert.deepEqual(reloaded.get().miniWindowBounds, { x: 180, y: 90 });

      // Clamp off-screen mini coordinates safely back into monitor workArea
      const clamped = clampBoundsToWorkArea(
        { x: 9999, y: -50 },
        { x: 0, y: 0, width: 1920, height: 1040 },
        { width: MINI_WINDOW_WIDTH, height: MINI_WINDOW_HEIGHT },
      );
      assert.equal(clamped.x, 1920 - MINI_WINDOW_WIDTH);
      assert.equal(clamped.y, 0);

      // Verify sanitized fallbacks on corrupt input
      const clean = sanitizeRuntimePreferences({ wakeSensitivity: 5, miniWindowBounds: 'bad' });
      assert.equal(clean.wakeSensitivity, 0.9);
      assert.equal(clean.miniWindowBounds, null);
      assert.equal(DEFAULT_RUNTIME_PREFERENCES.autoStartAtLogin, false);
      assert.deepEqual(
        buildLoginItemArgs({ isDefaultApp: true, appRootDir: 'C:\\Apps\\desktop' }),
        ['C:\\Apps\\desktop', '--background-launch'],
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('hides main window on close, stays resident in tray, secures mini window, and exits cleanly', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'astrix-s2-tray-'));
    const prefsFile = path.join(tmpDir, 'runtime-preferences.json');

    try {
      const store = createRuntimePreferencesStore({ filePath: prefsFile, platform: 'win32' });
      const createdWindows = [];
      const trayEvents = {};
      const sentMini = [];
      const sentMain = [];
      let menuTemplate = [];
      let appQuitCalled = false;
      let exitCbCount = 0;

      class MockBrowserWindow {
        constructor(options) {
          this.options = options;
          this._listeners = {};
          this._visible = false;
          this._destroyed = false;
          this.webContents = {
            mainFrame: { id: 1 },
            send: (ch, payload) => sentMini.push({ ch, payload }),
            setWindowOpenHandler: (fn) => {
              this.openHandler = fn;
            },
            on: (ev, fn) => {
              this._listeners[`wc:${ev}`] = fn;
            },
          };
          createdWindows.push(this);
        }
        setAlwaysOnTop() {}
        on(ev, fn) {
          this._listeners[ev] = fn;
        }
        once(ev, fn) {
          this._listeners[`once:${ev}`] = fn;
        }
        showInactive() {
          this._visible = true;
        }
        show() {
          this._visible = true;
        }
        hide() {
          this._visible = false;
        }
        isVisible() {
          return this._visible;
        }
        isDestroyed() {
          return this._destroyed;
        }
        destroy() {
          this._destroyed = true;
        }
        getPosition() {
          return [40, 40];
        }
        loadFile() {
          return Promise.resolve();
        }
      }

      class MockTray {
        constructor() {
          this._destroyed = false;
        }
        on(ev, fn) {
          trayEvents[ev] = fn;
        }
        setContextMenu() {}
        setToolTip() {}
        isDestroyed() {
          return this._destroyed;
        }
        destroy() {
          this._destroyed = true;
        }
      }

      const mainWinMock = {
        isDestroyed: () => false,
        webContents: { send: (ch, payload) => sentMain.push({ ch, payload }) },
      };

      const mgr = createTrayAndBackgroundManager({
        app: {
          quit: () => {
            appQuitCalled = true;
          },
        },
        BrowserWindow: MockBrowserWindow,
        Menu: {
          buildFromTemplate: (tpl) => {
            menuTemplate = tpl;
            return tpl;
          },
        },
        Tray: MockTray,
        nativeImage: { createEmpty: () => ({ isEmpty: () => true }), createFromPath: () => ({ isEmpty: () => true }) },
        screen: {
          getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 800 } }),
          getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 800 } }),
        },
        iconPath: '',
        miniPreloadPath: '/mock/miniPreload.cjs',
        miniHtmlPath: '/mock/mini/mini.html',
        preferencesStore: store,
        getMainWindow: () => mainWinMock,
        isSessionUnlocked: () => true,
        onExitRequested: () => {
          exitCbCount += 1;
        },
      });

      mgr.ensureTray();
      const mini = mgr.createOrShowMiniWindow();
      assert.ok(mini);
      assert.equal(mini.options.alwaysOnTop, true);
      assert.equal(mini.options.skipTaskbar, true);
      assert.equal(mini.options.webPreferences.contextIsolation, true);
      assert.equal(mini.options.webPreferences.nodeIntegration, false);
      assert.equal(mini.options.webPreferences.sandbox, true);
      assert.deepEqual(mini.openHandler({ url: 'https://evil.test' }), { action: 'deny' });

      // Sender guard rejects non-mini senders and child frames
      assert.equal(mgr.isMiniSender({ sender: mini.webContents, senderFrame: mini.webContents.mainFrame }), true);
      assert.equal(mgr.isMiniSender({ sender: mainWinMock.webContents, senderFrame: mini.webContents.mainFrame }), false);

      // Closing main window keeps background resident while backgroundAssistantEnabled=true
      assert.equal(mgr.shouldHideMainWindowOnClose(), true);

      // Toggle mute updates snapshot honestly without fake wake word claim
      const muted = mgr.applyPreferenceUpdates({ miniAssistantMuted: true });
      assert.equal(muted.state.muted, true);
      assert.equal(muted.state.wakeEngineStage, 'manual_whisper_stage2');
      assert.ok(sentMain.some((e) => e.ch === 'assistant:background-state' && e.payload.muted === true));
      assert.ok(sentMini.some((e) => e.ch === 'assistant:mini-state' && e.payload.muted === true));

      // Tray Exit ASTRIX Completely tears everything down and stops intercepting close
      const exitItem = menuTemplate.find((item) => item.label === 'Exit ASTRIX Completely');
      assert.ok(exitItem);
      exitItem.click();
      assert.equal(exitCbCount, 1);
      assert.equal(appQuitCalled, true);
      assert.equal(mgr.shouldHideMainWindowOnClose(), false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('keeps Electron main, preload, miniPreload, and loginItem safety invariants intact', () => {
    const mainSrc = fs.readFileSync(path.resolve('electron/main.cjs'), 'utf8');
    const preloadSrc = fs.readFileSync(path.resolve('electron/preload.cjs'), 'utf8');
    const miniPreloadSrc = fs.readFileSync(path.resolve('electron/miniPreload.cjs'), 'utf8');

    assert.match(mainSrc, /assistant:mini-get-state/);
    assert.match(mainSrc, /assistant:mini-exit/);
    assert.match(mainSrc, /backgroundManager\?\.isMiniSender\(event\)/);
    assert.match(mainSrc, /miniAssistantMuted/);
    assert.match(mainSrc, /--background-launch/);
    assert.match(preloadSrc, /getBackgroundSettings/);
    assert.match(preloadSrc, /updateBackgroundSettings/);
    assert.match(miniPreloadSrc, /miniAssistantAPI/);
    assert.doesNotMatch(miniPreloadSrc, /ipcRenderer\.send\(/);

    const unsupportedOs = applyOsAutoStartSetting({ appApi: { setLoginItemSettings: () => {} }, enabled: true, platform: 'linux' });
    assert.equal(unsupportedOs.ok, false);
  });
});
