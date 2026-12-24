import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { executeActionSafely, inspectDesktopBridge } from '../src/services/desktopBridge.js';

describe('ASTRIX Desktop Bridge Runtime & Safety Checks', () => {
  it('identifies Browser Preview mode vs incomplete bridge vs healthy Electron bridge', () => {
    const preview = inspectDesktopBridge({});
    assert.equal(preview.mode, 'browser_preview');
    assert.equal(preview.isElectronRuntime, false);
    assert.equal(preview.bridgeReady, false);

    const incomplete = inspectDesktopBridge({
      desktopAPI: {
        executeAction: async () => ({}),
      },
    });
    assert.equal(incomplete.mode, 'electron');
    assert.equal(incomplete.isElectronRuntime, true);
    assert.equal(incomplete.bridgeReady, false);
    assert.ok(incomplete.missingMethods.includes('getBridgeStatus'));

    const fullBridge = inspectDesktopBridge({
      desktopAPI: {
        appName: 'ASTRIX',
        platform: 'win32',
        executeAction: async () => ({}),
        authorizeSession: async () => ({}),
        clearSession: async () => ({}),
        getDeviceIdentity: async () => ({}),
        getBridgeStatus: async () => ({}),
        getPermissions: async () => ({}),
        updatePermissions: async () => ({}),
        getShortcuts: async () => ({}),
        updateShortcuts: async () => ({}),
        onModeShortcut: () => () => {},
      },
    });
    assert.equal(fullBridge.mode, 'electron');
    assert.equal(fullBridge.bridgeReady, true);
    assert.equal(fullBridge.missingMethods.length, 0);
  });

  it('refuses execution in Browser Preview and handles timeouts and malformed IPC replies safely', async () => {
    const previewErr = await executeActionSafely(
      { actionId: 'create_folder', requestId: 'req-1' },
      { win: {} },
    );
    assert.equal(previewErr.ok, false);
    assert.equal(previewErr.status, 'error');
    assert.equal(previewErr.details.requiresDesktopApp, true);
    assert.match(previewErr.message, /unavailable in Browser Preview/i);

    const makeWin = (executeImpl) => ({
      desktopAPI: {
        executeAction: executeImpl,
        authorizeSession: async () => ({}),
        clearSession: async () => ({}),
        getDeviceIdentity: async () => ({}),
        getBridgeStatus: async () => ({}),
        getPermissions: async () => ({}),
        updatePermissions: async () => ({}),
        getShortcuts: async () => ({}),
        updateShortcuts: async () => ({}),
        onModeShortcut: () => () => {},
      },
    });

    const malformed = await executeActionSafely(
      { actionId: 'open_app', requestId: 'req-2' },
      { win: makeWin(async () => 'unexpected-string') },
    );
    assert.equal(malformed.ok, false);
    assert.match(malformed.message, /malformed/i);

    const timedOut = await executeActionSafely(
      { actionId: 'open_app', requestId: 'req-3' },
      {
        timeoutMs: 25,
        win: makeWin(() => new Promise(() => {})),
      },
    );
    assert.equal(timedOut.ok, false);
    assert.match(timedOut.message, /timed out/i);
  });
});
