import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { mergeLiveTaskIntoHistory, normalizeRestoredTaskList } from '../src/utils/taskHistory.js';

const require = createRequire(import.meta.url);
const { authorizeBackendRequest, requireUnlockedIpcSession } = require('../electron/ipcSecurity.cjs');
const { createSessionAuthManager } = require('../electron/sessionAuth.cjs');
const {
  executeDeviceAction,
  resolveWorkspaceEntryRelativePath,
} = require('../electron/deviceAgent.cjs');

function encodeBase64Url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function createSignedJwt({ header, payload, privateKey }) {
  const headerB64 = encodeBase64Url(JSON.stringify(header));
  const payloadB64 = encodeBase64Url(JSON.stringify(payload));
  const signingInput = `${headerB64}.${payloadB64}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const sigB64 = encodeBase64Url(signer.sign(privateKey));
  return `${signingInput}.${sigB64}`;
}

describe('Phase 5A FIX 1 — Electron IPC & Malformed JWT Security', () => {
  it('blocks shortcuts, permissions, device identity, and protected backend proxy calls when session is locked', async () => {
    const manager = createSessionAuthManager({ expectedProjectId: 'astrix-test-proj' });

    const lockedShortcuts = requireUnlockedIpcSession(true, manager);
    assert.equal(lockedShortcuts.ok, false);
    assert.match(lockedShortcuts.reason, /locked/i);

    const lockedProfileProxy = authorizeBackendRequest({
      senderAuthorized: true,
      payload: { method: 'GET', pathSuffix: '/users/profile', token: 'some.jwt.token' },
      sessionAuth: manager,
    });
    assert.equal(lockedProfileProxy.allowed, false);
    assert.equal(lockedProfileProxy.response.status, 401);
    assert.equal(lockedProfileProxy.response.json.error.code, 'SESSION_LOCKED');

    const lockedTasksProxy = authorizeBackendRequest({
      senderAuthorized: true,
      payload: { method: 'GET', pathSuffix: '/tasks', token: 'some.jwt.token' },
      sessionAuth: manager,
    });
    assert.equal(lockedTasksProxy.allowed, false);
    assert.equal(lockedTasksProxy.response.status, 401);

    // Public routes and /auth/verify remain allowed so sign-in and health probes still work
    const healthPublic = authorizeBackendRequest({
      senderAuthorized: true,
      payload: { method: 'GET', pathSuffix: '/health' },
      sessionAuth: manager,
    });
    assert.equal(healthPublic.allowed, true);
    assert.equal(healthPublic.isPublic, true);

    const verifyNoToken = authorizeBackendRequest({
      senderAuthorized: true,
      payload: { method: 'POST', pathSuffix: '/auth/verify' },
      sessionAuth: manager,
    });
    assert.equal(verifyNoToken.allowed, false);
    assert.equal(verifyNoToken.response.status, 401);

    const verifyWithToken = authorizeBackendRequest({
      senderAuthorized: true,
      payload: { method: 'POST', pathSuffix: '/auth/verify', token: 'header.payload.sig' },
      sessionAuth: manager,
    });
    assert.equal(verifyWithToken.allowed, true);

    // Unauthorized Electron sender is always rejected
    const badSender = authorizeBackendRequest({
      senderAuthorized: false,
      payload: { method: 'GET', pathSuffix: '/health' },
      sessionAuth: manager,
    });
    assert.equal(badSender.allowed, false);
    assert.equal(badSender.response.status, 403);
  });

  it('rejects malformed, expired, and tampered JWTs without falling back to backend auth, while permitting backend fallback only on cert fetch outage', async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const nowMs = 1_800_000_000_000;
    let backendCalls = 0;

    const manager = createSessionAuthManager({
      expectedProjectId: 'astrix-test-proj',
      backendApiBaseUrl: 'http://127.0.0.1:4000/api',
      nowFn: () => nowMs,
      fetchFn: async (url) => {
        if (url.includes('securetoken@system.gserviceaccount.com')) {
          return {
            ok: true,
            headers: { get: () => 'max-age=300' },
            json: async () => ({ 'kid-1': publicKey }),
          };
        }
        backendCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, profile: { uid: 'alice-uid', email: 'alice@example.com' } }),
        };
      },
    });

    for (const malformed of ['', 'opaque-not-jwt', 'part1.part2', 'a.b.c!', 'e30.e30.sig']) {
      const res = await manager.authorizeWithIdToken(malformed);
      assert.equal(res.ok, false);
    }
    assert.equal(backendCalls, 0, 'Malformed JWT must NEVER trigger backend fallback');

    const validJwt = createSignedJwt({
      header: { alg: 'RS256', kid: 'kid-1' },
      payload: {
        sub: 'alice-uid',
        email: 'alice@example.com',
        aud: 'astrix-test-proj',
        iss: 'https://securetoken.google.com/astrix-test-proj',
        iat: Math.floor(nowMs / 1000) - 10,
        exp: Math.floor(nowMs / 1000) + 600,
      },
      privateKey,
    });
    const tamperedJwt = `${validJwt.slice(0, -4)}ZZZZ`;
    const tamperedRes = await manager.authorizeWithIdToken(tamperedJwt);
    assert.equal(tamperedRes.ok, false);
    assert.equal(backendCalls, 0, 'Tampered signature must NEVER trigger backend fallback');

    // Legitimate signed JWT falls back cleanly to backend ONLY when Google cert fetch is unavailable
    const offlineManager = createSessionAuthManager({
      expectedProjectId: 'astrix-test-proj',
      backendApiBaseUrl: 'http://127.0.0.1:4000/api',
      nowFn: () => nowMs,
      fetchFn: async (url) => {
        if (url.includes('securetoken@system.gserviceaccount.com')) {
          throw new Error('offline certs unavailable');
        }
        backendCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, profile: { uid: 'alice-uid', email: 'alice@example.com' } }),
        };
      },
    });
    const fallbackRes = await offlineManager.authorizeWithIdToken(validJwt);
    assert.equal(fallbackRes.ok, true);
    assert.equal(fallbackRes.verifiedVia, 'backend_api');
    assert.equal(backendCalls, 1);

    // Once unlocked, protected IPC & backend proxy calls succeed cleanly
    assert.equal(requireUnlockedIpcSession(true, offlineManager).ok, true);
    const unlockedProxy = authorizeBackendRequest({
      senderAuthorized: true,
      payload: { method: 'GET', pathSuffix: '/tasks', token: validJwt },
      sessionAuth: offlineManager,
    });
    assert.equal(unlockedProxy.allowed, true);
  });
});

describe('Phase 5A FIX 2 — Honest Application & URL Launch Verification', () => {
  it('verifies matching active windows for open_app, open_in_vscode, open_app_or_web, and open_url without fixed delays', async () => {
    const verifiedVscode = await executeDeviceAction(
      {
        requestId: 'vsc-1',
        actionId: 'open_in_vscode',
        params: { rootId: 'documents', workspaceRelativePath: 'DemoProj' },
      },
      {
        app: { getPath: () => os.tmpdir() },
        existsSync: () => true,
        realpathSync: (p) => p,
        resolveAppExecutable: () => 'C:\\Program Files\\Microsoft VS Code\\Code.exe',
        spawnApp: async () => ({ pid: 5511 }),
        launchVerifyPollDelays: [0],
        isProcessAlive: () => true,
        uiAutomation: {
          listWindows: async () => ({
            ok: true,
            windows: [{ pid: 5511, processName: 'Code', title: 'Main.java - Visual Studio Code' }],
          }),
        },
        permissionPolicy: { allowSafeActions: true, allowWorkspaceFiles: true },
      },
    );
    assert.equal(verifiedVscode.ok, true);
    assert.equal(verifiedVscode.details.verified, true);
    assert.equal(verifiedVscode.details.verificationStatus, 'window_verified');
    assert.match(verifiedVscode.message, /verified active window/i);

    const verifiedUrl = await executeDeviceAction(
      { requestId: 'url-1', actionId: 'open_url', params: { url: 'https://github.com' } },
      {
        shell: { openExternal: async () => {} },
        launchVerifyPollDelays: [0],
        uiAutomation: {
          listWindows: async () => ({
            ok: true,
            windows: [{ pid: 2211, processName: 'chrome', title: 'GitHub - Google Chrome' }],
          }),
        },
        permissionPolicy: { allowSafeActions: true },
      },
    );
    assert.equal(verifiedUrl.ok, true);
    assert.equal(verifiedUrl.details.verified, true);
    assert.equal(verifiedUrl.details.verificationStatus, 'host_window_verified');

    // Reports unavailable honestly when UIA cannot run in session
    const unavailableApp = await executeDeviceAction(
      { requestId: 'app-unavail', actionId: 'open_app', params: { appId: 'notepad' } },
      {
        resolveAppExecutable: () => 'C:\\Windows\\System32\\notepad.exe',
        spawnApp: async () => ({ pid: 7788 }),
        launchVerifyPollDelays: [0],
        isProcessAlive: () => true,
        uiAutomation: {
          listWindows: async () => ({ ok: false, windows: [] }),
        },
        permissionPolicy: { allowSafeActions: true },
      },
    );
    assert.equal(unavailableApp.ok, true);
    assert.equal(unavailableApp.details.verified, false);
    assert.equal(unavailableApp.details.verificationStatus, 'verification_unavailable');
    assert.match(unavailableApp.message, /verification unavailable/i);

    // Reports window_not_observed honestly when listWindows works cleanly but finds no matching window
    const notObservedWeb = await executeDeviceAction(
      { requestId: 'aow-unobs', actionId: 'open_app_or_web', params: { targetId: 'whatsapp' } },
      {
        resolveAppOrWebTarget: () => null,
        shell: { openExternal: async () => {} },
        launchVerifyPollDelays: [0],
        uiAutomation: {
          listWindows: async () => ({ ok: true, windows: [] }),
        },
        permissionPolicy: { allowSafeActions: true },
      },
    );
    assert.equal(notObservedWeb.ok, true);
    assert.equal(notObservedWeb.details.verified, false);
    assert.equal(notObservedWeb.details.verificationStatus, 'window_not_observed');
  });
});

describe('Phase 5A FIX 3 — Workspace Path Boundary Security', () => {
  let tempRoot;
  let mockElectronApp;

  before(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'astrix-ws-boundary-'));
    const docsDir = path.join(tempRoot, 'Documents');
    fs.mkdirSync(path.join(docsDir, 'App', 'src'), { recursive: true });
    fs.mkdirSync(path.join(docsDir, 'App2'), { recursive: true });
    fs.writeFileSync(path.join(docsDir, 'App', 'src', 'index.js'), 'console.log("app-ok");\n');
    fs.writeFileSync(path.join(docsDir, 'App2', 'sibling.js'), 'console.log("wrong-sibling");\n');

    mockElectronApp = {
      getPath(key) {
        if (key === 'documents') return docsDir;
        return docsDir;
      },
    };
  });

  after(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('prevents App from matching sibling App2 and blocks path traversal while running valid nested entry files', async () => {
    const siblingCheck = resolveWorkspaceEntryRelativePath('App', 'App2/sibling.js');
    assert.equal(siblingCheck.ok, true);
    assert.equal(siblingCheck.relativePath, 'App/App2/sibling.js');

    const nestedCheck = resolveWorkspaceEntryRelativePath('App', 'App/src/index.js');
    assert.equal(nestedCheck.ok, true);
    assert.equal(nestedCheck.relativePath, 'App/src/index.js');

    const traversalCheck = resolveWorkspaceEntryRelativePath('App', '../App2/sibling.js');
    assert.equal(traversalCheck.ok, false);

    // Executing App2/sibling.js while scoped to workspaceRelativePath 'App' must NOT execute sibling App2/sibling.js
    const siblingRun = await executeDeviceAction(
      {
        requestId: 'ws-sib-1',
        actionId: 'run_workspace_program',
        params: {
          rootId: 'documents',
          workspaceRelativePath: 'App',
          runner: 'node_run',
          entryFile: 'App2/sibling.js',
        },
        userApproved: true,
      },
      { app: mockElectronApp },
    );
    assert.equal(siblingRun.ok, false);
    assert.equal(siblingRun.status, 'error');
    assert.match(siblingRun.message, /App\/App2\/sibling\.js.*does not exist/i);

    const traversalRun = await executeDeviceAction(
      {
        requestId: 'ws-trav-1',
        actionId: 'run_workspace_program',
        params: {
          rootId: 'documents',
          workspaceRelativePath: 'App',
          runner: 'node_run',
          entryFile: '../App2/sibling.js',
        },
        userApproved: true,
      },
      { app: mockElectronApp },
    );
    assert.equal(traversalRun.ok, false);
    assert.equal(traversalRun.status, 'rejected');

    // Valid nested path executes cleanly
    const validRun = await executeDeviceAction(
      {
        requestId: 'ws-ok-1',
        actionId: 'run_workspace_program',
        params: {
          rootId: 'documents',
          workspaceRelativePath: 'App',
          runner: 'node_run',
          entryFile: 'src/index.js',
        },
        userApproved: true,
      },
      { app: mockElectronApp },
    );
    assert.equal(validRun.ok, true);
    assert.match(validRun.message, /app-ok/);
  });
});

describe('Phase 5A FIX 5 — Persisted Task History Restoration', () => {
  it('marks interrupted prior tasks honestly, strips extra parameters, and merges live runs cleanly', () => {
    const restored = normalizeRestoredTaskList([
      {
        taskId: 'task-running-1',
        instruction: 'Open VS Code and run app',
        lifecycleState: 'running',
        totalSteps: 4,
        completedSteps: 2,
        steps: [
          { stepId: 'step-1', actionId: 'create_folder', label: 'Create folder', status: 'executed', params: { secret: 'nope' } },
          { stepId: 'step-2', actionId: 'open_in_vscode', label: 'Open VS Code', status: 'pending' },
        ],
      },
      {
        taskId: 'task-done-2',
        instruction: 'Open Chrome',
        lifecycleState: 'completed',
        totalSteps: 1,
        completedSteps: 1,
        statusMessage: 'Completed 1/1 steps.',
        steps: [{ stepId: 'step-1', actionId: 'open_app', label: 'Open Chrome', status: 'executed' }],
      },
    ]);

    assert.equal(restored.length, 2);
    assert.equal(restored[0].wasInterrupted, true);
    assert.equal(restored[0].displayState, 'interrupted');
    assert.equal(restored[0].displayStatusLabel, 'Interrupted');
    assert.match(restored[0].statusMessage, /previous session/i);
    assert.equal('params' in restored[0].steps[0], false);

    assert.equal(restored[1].wasInterrupted, false);
    assert.equal(restored[1].displayState, 'completed');

    const merged = mergeLiveTaskIntoHistory(restored, {
      taskId: 'task-running-1',
      instruction: 'Open VS Code and run app',
      lifecycleState: 'completed',
      totalSteps: 4,
      completedSteps: 4,
      statusMessage: 'Done',
    });
    assert.equal(merged.length, 2);
    assert.equal(merged[0].taskId, 'task-running-1');
    assert.equal(merged[0].displayState, 'completed');
  });
});
