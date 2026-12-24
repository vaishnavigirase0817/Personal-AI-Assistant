import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ApiClientError, createApiClient } from '../src/services/apiClient.js';
import { executeActionSafely, inspectDesktopBridge } from '../src/services/desktopBridge.js';
import { mapFirebaseAuthError, signInWithGoogle } from '../src/services/firebase.js';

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

  it('handles non-JSON 5xx responses without falsely expiring the user session', async () => {
    let sessionExpiredCalls = 0;
    const client = createApiClient({
      getIdTokenFn: async () => 'mock-id-token',
      fetchFn: async () => ({
        ok: false,
        status: 502,
        json: async () => {
          throw new SyntaxError('Unexpected token < in JSON');
        },
      }),
    });
    client.setSessionExpiredHandler(() => {
      sessionExpiredCalls += 1;
    });

    await assert.rejects(
      () => client.getProfile(),
      (err) => err instanceof ApiClientError && err.status === 502 && err.code === 'API_ERROR',
    );
    assert.equal(sessionExpiredCalls, 0);
  });

  it('handles file:// packaged Google OAuth requirement and Electron IPC failures cleanly', async () => {
    let ipcCalled = false;
    await assert.rejects(
      () =>
        signInWithGoogle({
          clientId: 'your-google-oauth-client-id.apps.googleusercontent.com',
          win: {
            location: { protocol: 'file:' },
            desktopAPI: {
              startGoogleSignIn: async () => {
                ipcCalled = true;
                return { ok: true, idToken: 'unused' };
              },
            },
          },
        }),
      /VITE_GOOGLE_OAUTH_CLIENT_ID/,
    );
    assert.equal(ipcCalled, false);

    await assert.rejects(
      () =>
        signInWithGoogle({
          clientId: '1234567890-validclientid.apps.googleusercontent.com',
          win: {
            desktopAPI: {
              startGoogleSignIn: async () => ({
                ok: false,
                error: 'Google Sign-In timed out. Please try again.',
              }),
            },
          },
        }),
      /timed out/i,
    );

    const cleaned = mapFirebaseAuthError(
      new Error("Error invoking remote method 'assistant:google-signin': Error: Custom OAuth message"),
    );
    assert.equal(cleaned, 'Custom OAuth message');
  });

  it('routes file:// packaged backend API calls and CORS-blocked loopback calls via Electron IPC proxy cleanly', async () => {
    const proxiedCalls = [];
    const client = createApiClient({
      getIdTokenFn: async () => 'mock-jwt',
      fetchFn: async () => {
        throw new TypeError('Failed to fetch');
      },
      win: {
        location: { protocol: 'file:' },
        desktopAPI: {
          backendRequest: async (payload) => {
            proxiedCalls.push(payload);
            if (payload.pathSuffix === '/health') {
              return { ok: true, status: 200, networkError: false, json: { ok: true, firebaseConfigured: true } };
            }
            return { ok: true, status: 200, networkError: false, json: { ok: true, profile: { uid: 'u1' } } };
          },
        },
      },
    });

    const health = await client.checkHealth();
    assert.equal(health.ok, true);
    assert.equal(health.firebaseConfigured, true);

    const profileRes = await client.getProfile();
    assert.equal(profileRes.profile.uid, 'u1');
    assert.equal(proxiedCalls.length, 2);
    assert.equal(proxiedCalls[1].pathSuffix, '/users/profile');
  });
});
