const EXPECTED_BRIDGE_METHODS = [
  'executeAction',
  'authorizeSession',
  'clearSession',
  'getDeviceIdentity',
  'getBridgeStatus',
  'getPermissions',
  'updatePermissions',
  'getShortcuts',
  'updateShortcuts',
  'onModeShortcut',
];

export function inspectDesktopBridge(win = typeof window !== 'undefined' ? window : null) {
  const desktopApi = win && win.desktopAPI ? win.desktopAPI : null;
  if (!desktopApi || typeof desktopApi !== 'object') {
    return {
      mode: 'browser_preview',
      isElectronRuntime: false,
      bridgeReady: false,
      missingMethods: [...EXPECTED_BRIDGE_METHODS],
      appName: 'Browser Preview',
      platform: 'web',
    };
  }

  const missingMethods = EXPECTED_BRIDGE_METHODS.filter(
    (methodName) => typeof desktopApi[methodName] !== 'function',
  );

  return {
    mode: 'electron',
    isElectronRuntime: true,
    bridgeReady: missingMethods.length === 0,
    missingMethods,
    appName: typeof desktopApi.appName === 'string' ? desktopApi.appName : 'ASTRIX',
    platform: typeof desktopApi.platform === 'string' ? desktopApi.platform : 'unknown',
  };
}

export async function executeActionSafely(
  payload,
  { timeoutMs = 25000, win = typeof window !== 'undefined' ? window : null } = {},
) {
  const bridge = inspectDesktopBridge(win);
  if (!bridge.isElectronRuntime) {
    return {
      ok: false,
      actionId: payload?.actionId || 'unknown',
      requestId: payload?.requestId || '',
      status: 'error',
      message:
        'Desktop device bridge (window.desktopAPI) is unavailable in Browser Preview. Open the ASTRIX Electron desktop app to execute Windows actions.',
      details: { requiresDesktopApp: true },
    };
  }

  if (!bridge.bridgeReady) {
    return {
      ok: false,
      actionId: payload?.actionId || 'unknown',
      requestId: payload?.requestId || '',
      status: 'error',
      message: `Electron desktop bridge is incomplete (missing: ${bridge.missingMethods.join(', ')}). Restart the Electron app.`,
      details: { missingMethods: bridge.missingMethods },
    };
  }

  let timerId = null;
  try {
    const executionPromise = win.desktopAPI.executeAction(payload);
    const timeoutPromise = new Promise((_resolve, reject) => {
      timerId = setTimeout(() => {
        reject(new Error(`Electron IPC timed out after ${timeoutMs} ms.`));
      }, timeoutMs);
    });

    const result = await Promise.race([executionPromise, timeoutPromise]);
    if (
      !result ||
      typeof result !== 'object' ||
      typeof result.ok !== 'boolean' ||
      typeof result.status !== 'string'
    ) {
      return {
        ok: false,
        actionId: payload?.actionId || 'unknown',
        requestId: payload?.requestId || '',
        status: 'error',
        message: 'Electron device bridge returned a malformed execution response.',
      };
    }

    return result;
  } catch (error) {
    return {
      ok: false,
      actionId: payload?.actionId || 'unknown',
      requestId: payload?.requestId || '',
      status: 'error',
      message: `IPC execution failed: ${error?.message || 'Unknown IPC error.'}`,
    };
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }
}
