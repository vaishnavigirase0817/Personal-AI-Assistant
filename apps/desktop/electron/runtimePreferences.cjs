const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_RUNTIME_PREFERENCES = Object.freeze({
  backgroundAssistantEnabled: true,
  autoStartAtLogin: false,
  miniAssistantVisible: true,
  miniAlwaysOnTop: true,
  miniAssistantPaused: false,
  miniAssistantMuted: false,
  miniMinimized: false,
  miniSizePreset: 'medium',
  miniCustomSize: { width: 348, height: 74 },
  wakeSensitivity: 0.55,
  wakeListenTimeoutMs: 7000,
  miniWindowBounds: null,
});

const MINI_SIZE_PRESETS = Object.freeze({
  small: { width: 260, height: 60 },
  medium: { width: 348, height: 74 },
  large: { width: 420, height: 100 },
});

function sanitizeMiniSize(rawSize, fallback = MINI_SIZE_PRESETS.medium) {
  if (!rawSize || typeof rawSize !== 'object' || Array.isArray(rawSize)) {
    return { ...fallback };
  }
  const w = Number(rawSize.width);
  const h = Number(rawSize.height);
  if (!Number.isFinite(w) || !Number.isFinite(h)) {
    return { ...fallback };
  }
  return {
    width: Math.min(540, Math.max(250, Math.round(w))),
    height: Math.min(140, Math.max(58, Math.round(h))),
  };
}

function sanitizeWakeSensitivity(rawValue, fallback = DEFAULT_RUNTIME_PREFERENCES.wakeSensitivity) {
  const num = Number(rawValue);
  if (!Number.isFinite(num)) {
    return fallback;
  }
  return Math.min(0.9, Math.max(0.25, Math.round(num * 100) / 100));
}

function sanitizeListenTimeoutMs(
  rawValue,
  fallback = DEFAULT_RUNTIME_PREFERENCES.wakeListenTimeoutMs,
) {
  const num = Number(rawValue);
  if (!Number.isFinite(num)) {
    return fallback;
  }
  return Math.min(15000, Math.max(3000, Math.round(num)));
}

function sanitizeBounds(rawBounds) {
  if (!rawBounds || typeof rawBounds !== 'object' || Array.isArray(rawBounds)) {
    return null;
  }
  const x = Number(rawBounds.x);
  const y = Number(rawBounds.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return null;
  }
  return { x: Math.round(x), y: Math.round(y) };
}

function clampBoundsToWorkArea(
  bounds,
  workArea = { x: 0, y: 0, width: 1440, height: 900 },
  windowSize = { width: 312, height: 72 },
) {
  const waX = Number.isFinite(workArea?.x) ? workArea.x : 0;
  const waY = Number.isFinite(workArea?.y) ? workArea.y : 0;
  const waW = Number.isFinite(workArea?.width) && workArea.width > 0 ? workArea.width : 1440;
  const waH = Number.isFinite(workArea?.height) && workArea.height > 0 ? workArea.height : 900;
  const winW = Number.isFinite(windowSize?.width) && windowSize.width > 0 ? windowSize.width : 312;
  const winH = Number.isFinite(windowSize?.height) && windowSize.height > 0 ? windowSize.height : 72;

  const defaultX = waX + Math.max(16, waW - winW - 24);
  const defaultY = waY + Math.max(16, waH - winH - 24);
  const candidate = sanitizeBounds(bounds);
  if (!candidate) {
    return { x: defaultX, y: defaultY };
  }

  const maxX = Math.max(waX, waX + waW - winW);
  const maxY = Math.max(waY, waY + waH - winH);
  return {
    x: Math.min(maxX, Math.max(waX, candidate.x)),
    y: Math.min(maxY, Math.max(waY, candidate.y)),
  };
}

function sanitizeRuntimePreferences(patch = {}, current = DEFAULT_RUNTIME_PREFERENCES) {
  const base = { ...DEFAULT_RUNTIME_PREFERENCES, ...(current || {}) };
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return base;
  }

  return {
    backgroundAssistantEnabled:
      typeof patch.backgroundAssistantEnabled === 'boolean'
        ? patch.backgroundAssistantEnabled
        : Boolean(base.backgroundAssistantEnabled),
    autoStartAtLogin:
      typeof patch.autoStartAtLogin === 'boolean'
        ? patch.autoStartAtLogin
        : Boolean(base.autoStartAtLogin),
    miniAssistantVisible:
      typeof patch.miniAssistantVisible === 'boolean'
        ? patch.miniAssistantVisible
        : Boolean(base.miniAssistantVisible),
    miniAlwaysOnTop:
      typeof patch.miniAlwaysOnTop === 'boolean'
        ? patch.miniAlwaysOnTop
        : base.miniAlwaysOnTop !== false,
    miniAssistantPaused:
      typeof patch.miniAssistantPaused === 'boolean'
        ? patch.miniAssistantPaused
        : Boolean(base.miniAssistantPaused),
    miniAssistantMuted:
      typeof patch.miniAssistantMuted === 'boolean'
        ? patch.miniAssistantMuted
        : Boolean(base.miniAssistantMuted),
    miniMinimized:
      typeof patch.miniMinimized === 'boolean'
        ? patch.miniMinimized
        : Boolean(base.miniMinimized),
    miniSizePreset:
      typeof patch.miniSizePreset === 'string' &&
      ['small', 'medium', 'large', 'custom'].includes(patch.miniSizePreset)
        ? patch.miniSizePreset
        : base.miniSizePreset || 'medium',
    miniCustomSize:
      patch.miniCustomSize !== undefined
        ? sanitizeMiniSize(patch.miniCustomSize, base.miniCustomSize || MINI_SIZE_PRESETS.medium)
        : sanitizeMiniSize(base.miniCustomSize, MINI_SIZE_PRESETS.medium),
    wakeSensitivity:
      patch.wakeSensitivity !== undefined
        ? sanitizeWakeSensitivity(patch.wakeSensitivity, base.wakeSensitivity)
        : sanitizeWakeSensitivity(base.wakeSensitivity),
    wakeListenTimeoutMs:
      patch.wakeListenTimeoutMs !== undefined
        ? sanitizeListenTimeoutMs(patch.wakeListenTimeoutMs, base.wakeListenTimeoutMs)
        : sanitizeListenTimeoutMs(base.wakeListenTimeoutMs),
    miniWindowBounds:
      patch.miniWindowBounds !== undefined
        ? sanitizeBounds(patch.miniWindowBounds)
        : sanitizeBounds(base.miniWindowBounds),
  };
}

function buildLoginItemArgs({ isDefaultApp = Boolean(process.defaultApp), appRootDir = '' } = {}) {
  if (isDefaultApp && appRootDir) {
    return [appRootDir, '--background-launch'];
  }
  return ['--background-launch'];
}

function applyOsAutoStartSetting({
  appApi,
  enabled,
  platform = process.platform,
  isDefaultApp = Boolean(process.defaultApp),
  appRootDir = path.resolve(__dirname, '..'),
} = {}) {
  if (!appApi || typeof appApi.setLoginItemSettings !== 'function') {
    return { ok: false, applied: false, reason: 'setLoginItemSettings unavailable' };
  }
  if (platform !== 'win32' && platform !== 'darwin') {
    return { ok: false, applied: false, reason: `Unsupported OS auto-start platform: ${platform}` };
  }
  const launchArgs = buildLoginItemArgs({ isDefaultApp, appRootDir });
  try {
    appApi.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      args: enabled ? launchArgs : [],
    });
    return { ok: true, applied: true, openAtLogin: Boolean(enabled), args: launchArgs };
  } catch (error) {
    return {
      ok: false,
      applied: false,
      reason: error?.message || 'Unable to update OS sign-in startup setting.',
    };
  }
}

function createRuntimePreferencesStore({
  filePath = '',
  appApi = null,
  platform = process.platform,
  isDefaultApp = Boolean(process.defaultApp),
  appRootDir = path.resolve(__dirname, '..'),
} = {}) {
  let state = { ...DEFAULT_RUNTIME_PREFERENCES };

  function load() {
    if (filePath && fs.existsSync(filePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        state = sanitizeRuntimePreferences(parsed, DEFAULT_RUNTIME_PREFERENCES);
      } catch {
        state = { ...DEFAULT_RUNTIME_PREFERENCES };
      }
    }
    if (
      appApi &&
      typeof appApi.getLoginItemSettings === 'function' &&
      (platform === 'win32' || platform === 'darwin')
    ) {
      try {
        const launchArgs = buildLoginItemArgs({ isDefaultApp, appRootDir });
        const loginState = appApi.getLoginItemSettings({ args: launchArgs });
        if (typeof loginState?.openAtLogin === 'boolean' && loginState.openAtLogin !== state.autoStartAtLogin) {
          // If OS startup setting was enabled externally in Windows Task Manager/Settings, respect true if not opted out
          state = {
            ...state,
            autoStartAtLogin: loginState.openAtLogin,
          };
        }
      } catch {
        // Keep persisted JSON preference
      }
    }
    return { ...state };
  }

  function persist() {
    if (!filePath) {
      return;
    }
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
    } catch {
      // Non-fatal persistence error
    }
  }

  function get() {
    return { ...state };
  }

  function update(patch = {}) {
    const prevAutoStart = state.autoStartAtLogin;
    const nextState = sanitizeRuntimePreferences(patch, state);
    let autoStartResult = { ok: true, applied: false };
    if (
      patch &&
      typeof patch === 'object' &&
      typeof patch.autoStartAtLogin === 'boolean' &&
      patch.autoStartAtLogin !== prevAutoStart
    ) {
      autoStartResult = applyOsAutoStartSetting({
        appApi,
        enabled: nextState.autoStartAtLogin,
        platform,
        isDefaultApp,
        appRootDir,
      });
    }
    state = nextState;
    persist();
    return {
      preferences: { ...state },
      autoStartResult,
    };
  }

  load();

  return {
    get,
    update,
    load,
  };
}

module.exports = {
  DEFAULT_RUNTIME_PREFERENCES,
  MINI_SIZE_PRESETS,
  applyOsAutoStartSetting,
  buildLoginItemArgs,
  clampBoundsToWorkArea,
  createRuntimePreferencesStore,
  sanitizeMiniSize,
  sanitizeRuntimePreferences,
};
