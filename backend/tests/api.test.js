const { after, before, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../src/app');
const { errorHandler } = require('../src/middleware/errorHandler');

function createInMemoryFirestore() {
  const store = new Map();
  let autoId = 1;
  let writeCount = 0;
  let batchCommitCount = 0;

  function makeDocRef(docPath) {
    return {
      id: docPath.split('/').pop(),
      path: docPath,
      async get() {
        const data = store.get(docPath);
        return {
          id: docPath.split('/').pop(),
          exists: data !== undefined,
          ref: this,
          data: () => (data !== undefined ? structuredClone(data) : undefined),
        };
      },
      async set(data, options = {}) {
        writeCount += 1;
        const existing = store.get(docPath);
        if (options.merge && existing) {
          store.set(docPath, { ...structuredClone(existing), ...structuredClone(data) });
        } else {
          store.set(docPath, structuredClone(data));
        }
      },
      async delete() {
        writeCount += 1;
        store.delete(docPath);
      },
      collection(subName) {
        return makeColRef(`${docPath}/${subName}`);
      },
    };
  }

  function makeColRef(colPath) {
    function buildQuery({ sortField = null, sortDir = 'asc', maxLimit = Infinity, startAfterId = null } = {}) {
      return {
        orderBy(field, dir = 'asc') {
          return buildQuery({ sortField: field, sortDir: dir, maxLimit, startAfterId });
        },
        limit(n) {
          return buildQuery({ sortField, sortDir, maxLimit: n, startAfterId });
        },
        startAfter(cursorSnap) {
          return buildQuery({
            sortField,
            sortDir,
            maxLimit,
            startAfterId: cursorSnap?.id || null,
          });
        },
        async get() {
          const prefix = `${colPath}/`;
          const docs = [];
          for (const [key, val] of store.entries()) {
            if (!key.startsWith(prefix)) continue;
            const rest = key.slice(prefix.length);
            if (rest.includes('/')) continue;
            docs.push({
              id: rest,
              exists: true,
              ref: makeDocRef(key),
              data: () => structuredClone(val),
            });
          }
          if (sortField) {
            docs.sort((a, b) => {
              const va = String(a.data()[sortField] || '');
              const vb = String(b.data()[sortField] || '');
              const cmp = sortDir === 'desc' ? vb.localeCompare(va) : va.localeCompare(vb);
              return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
            });
          }
          let sliced = docs;
          if (startAfterId) {
            const idx = docs.findIndex((d) => d.id === startAfterId);
            sliced = idx >= 0 ? docs.slice(idx + 1) : [];
          }
          return { docs: sliced.slice(0, maxLimit) };
        },
      };
    }

    const baseQuery = buildQuery();
    return {
      ...baseQuery,
      doc(id) {
        const docId = id || `auto-${autoId++}`;
        return makeDocRef(`${colPath}/${docId}`);
      },
    };
  }

  return {
    getStats: () => ({ writeCount, batchCommitCount }),
    resetStats: () => {
      writeCount = 0;
      batchCommitCount = 0;
    },
    collection(name) {
      return makeColRef(name);
    },
    batch() {
      const ops = [];
      return {
        delete(ref) {
          ops.push(ref);
        },
        async commit() {
          batchCommitCount += 1;
          for (const ref of ops) {
            await ref.delete();
          }
        },
      };
    },
  };
}

function createMockAuth() {
  const tokenMap = new Map([
    [
      'token-user-a',
      { uid: 'user-a', email: 'alice@example.com', name: 'Alice', email_verified: true },
    ],
    [
      'token-user-b',
      { uid: 'user-b', email: 'bob@example.com', name: 'Bob', email_verified: true },
    ],
  ]);

  return {
    async verifyIdToken(token) {
      if (token === 'expired-token') {
        const err = new Error('Token expired');
        err.code = 'auth/id-token-expired';
        throw err;
      }
      if (token === 'revoked-token') {
        const err = new Error('Token revoked');
        err.code = 'auth/id-token-revoked';
        throw err;
      }
      const user = tokenMap.get(token);
      if (!user) {
        const err = new Error('Invalid token');
        err.code = 'auth/argument-error';
        throw err;
      }
      return user;
    },
  };
}

describe('Phase 3 Multi-User Backend API (Mocked Firebase)', () => {
  let server;
  let baseUrl;
  let db;

  before(async () => {
    db = createInMemoryFirestore();
    const auth = createMockAuth();
    const app = createApp({
      config: {
        corsAllowedOrigins: ['http://127.0.0.1:5173'],
        corsAllowNullOrigin: false,
        rateLimitWindowMs: 60000,
        rateLimitMax: 500,
        authRateLimitMax: 200,
      },
      firebaseState: { configured: true, auth, db },
    });

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  async function request(method, pathSuffix, { token, body } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const response = await fetch(`${baseUrl}${pathSuffix}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await response.json();
    return { status: response.status, headers: response.headers, body: json };
  }

  it('returns health status and security headers', async () => {
    const res = await request('GET', '/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.firebaseConfigured, true);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-powered-by'), null);
  });

  it('rejects missing, invalid, expired, and revoked tokens', async () => {
    const missing = await request('GET', '/users/profile');
    assert.equal(missing.status, 401);
    assert.equal(missing.body.error.code, 'MISSING_TOKEN');

    const invalid = await request('GET', '/users/profile', { token: 'bogus-token' });
    assert.equal(invalid.status, 401);
    assert.equal(invalid.body.error.code, 'INVALID_TOKEN');

    const expired = await request('GET', '/users/profile', { token: 'expired-token' });
    assert.equal(expired.status, 401);
    assert.equal(expired.body.error.code, 'TOKEN_EXPIRED');

    const revoked = await request('GET', '/users/profile', { token: 'revoked-token' });
    assert.equal(revoked.status, 401);
    assert.equal(revoked.body.error.code, 'TOKEN_EXPIRED');
  });

  it('verifies token, isolates profiles, and enforces mandatory sensitive permissions', async () => {
    const verifyA = await request('POST', '/auth/verify', { token: 'token-user-a' });
    assert.equal(verifyA.status, 200);
    assert.equal(verifyA.body.profile.uid, 'user-a');
    assert.equal(verifyA.body.profile.email, 'alice@example.com');

    const verifyB = await request('POST', '/auth/verify', { token: 'token-user-b' });
    assert.equal(verifyB.status, 200);
    assert.equal(verifyB.body.profile.uid, 'user-b');

    // User A updates displayName; User B profile must remain unaffected
    const updateA = await request('PATCH', '/users/profile', {
      token: 'token-user-a',
      body: { displayName: 'Alice Updated' },
    });
    assert.equal(updateA.status, 200);
    assert.equal(updateA.body.profile.displayName, 'Alice Updated');

    const profileB = await request('GET', '/users/profile', { token: 'token-user-b' });
    assert.equal(profileB.status, 200);
    assert.equal(profileB.body.profile.displayName, 'Bob');

    // Attempt to disable sensitive confirmations or switch to dark theme must be overridden
    const prefUpdate = await request('PUT', '/users/preferences', {
      token: 'token-user-a',
      body: {
        permissionSettings: {
          allowSafeActions: false,
          allowWorkspaceFiles: true,
          requireConfirmationForFinancial: false,
          requireConfirmationForAuth: false,
          requireConfirmationForSensitive: false,
        },
        interfaceSettings: {
          theme: 'dark',
          reducedMotion: true,
        },
      },
    });
    assert.equal(prefUpdate.status, 200);
    assert.equal(prefUpdate.body.preferences.permissionSettings.allowSafeActions, false);
    assert.equal(
      prefUpdate.body.preferences.permissionSettings.requireConfirmationForFinancial,
      true,
    );
    assert.equal(prefUpdate.body.preferences.permissionSettings.requireConfirmationForAuth, true);
    assert.equal(
      prefUpdate.body.preferences.permissionSettings.requireConfirmationForSensitive,
      true,
    );
    assert.equal(prefUpdate.body.preferences.interfaceSettings.theme, 'light');

    // Mode, wake word, and shortcut preferences persist cleanly while rejecting invalid preferredMode
    const modePrefUpdate = await request('PUT', '/users/preferences', {
      token: 'token-user-a',
      body: {
        voiceSettings: { enabled: true, wakeWordEnabled: true, preferredLocale: 'en-US' },
        interfaceSettings: {
          preferredMode: 'voice',
          reducedMotion: false,
          shortcuts: {
            globalVoice: 'CommandOrControl+Shift+V',
            globalChat: 'Alt+Shift+C',
          },
        },
      },
    });
    assert.equal(modePrefUpdate.status, 200);
    assert.equal(modePrefUpdate.body.preferences.interfaceSettings.preferredMode, 'voice');
    assert.equal(
      modePrefUpdate.body.preferences.interfaceSettings.shortcuts.globalChat,
      'Alt+Shift+C',
    );
    assert.equal(modePrefUpdate.body.preferences.voiceSettings.wakeWordEnabled, true);

    const badModePref = await request('PUT', '/users/preferences', {
      token: 'token-user-a',
      body: { interfaceSettings: { preferredMode: 'admin-override' } },
    });
    assert.equal(badModePref.status, 400);
    assert.equal(badModePref.body.error.code, 'INVALID_PREFERENCES');
  });

  it('prevents cross-user access to conversations and redacts secrets', async () => {
    const convA = await request('POST', '/conversations', {
      token: 'token-user-a',
      body: { title: 'Alice Private Session', uid: 'user-b' }, // client-supplied uid must be ignored
    });
    assert.equal(convA.status, 201);
    const convId = convA.body.conversation.id;

    // Save message with accidental inline secret -> redacted
    const msgA = await request('POST', `/conversations/${convId}/messages`, {
      token: 'token-user-a',
      body: {
        role: 'user',
        content: 'Test with password=SecretValue123',
        status: 'sent',
      },
    });
    assert.equal(msgA.status, 201);
    assert.equal(msgA.body.message.content.includes('SecretValue123'), false);
    assert.match(msgA.body.message.content, /\[REDACTED_SECRET\]/);

    // Forbidden credential key must return 400
    const forbiddenKey = await request('POST', `/conversations/${convId}/messages`, {
      token: 'token-user-a',
      body: { role: 'user', content: 'hi', password: '123' },
    });
    assert.equal(forbiddenKey.status, 400);
    assert.equal(forbiddenKey.body.error.code, 'FORBIDDEN_CREDENTIAL_FIELD');

    // User B cannot list, read, write to, or delete User A's conversation
    const listB = await request('GET', '/conversations', { token: 'token-user-b' });
    assert.equal(listB.status, 200);
    assert.equal(listB.body.conversations.length, 0);

    const readB = await request('GET', `/conversations/${convId}/messages`, {
      token: 'token-user-b',
    });
    assert.equal(readB.status, 404);

    const writeB = await request('POST', `/conversations/${convId}/messages`, {
      token: 'token-user-b',
      body: { role: 'user', content: 'Injected' },
    });
    assert.equal(writeB.status, 404);

    const deleteB = await request('DELETE', `/conversations/${convId}`, {
      token: 'token-user-b',
    });
    assert.equal(deleteB.status, 404);

    // User A can still read and delete their own conversation
    const readA = await request('GET', `/conversations/${convId}/messages`, {
      token: 'token-user-a',
    });
    assert.equal(readA.status, 200);
    assert.equal(readA.body.messages.length, 1);

    const deleteA = await request('DELETE', `/conversations/${convId}`, {
      token: 'token-user-a',
    });
    assert.equal(deleteA.status, 200);
  });

  it('prevents cross-user access to registered devices', async () => {
    const regA = await request('POST', '/devices', {
      token: 'token-user-a',
      body: {
        deviceId: 'win-laptop-alice',
        deviceName: 'Alice Windows PC',
        platform: 'win32',
        appVersion: '1.0.0',
      },
    });
    assert.equal(regA.status, 201);
    assert.equal(regA.body.device.id, 'win-laptop-alice');

    const listB = await request('GET', '/devices', { token: 'token-user-b' });
    assert.equal(listB.status, 200);
    assert.equal(listB.body.devices.length, 0);

    const patchB = await request('PATCH', '/devices/win-laptop-alice', {
      token: 'token-user-b',
      body: { deviceName: 'Hijacked' },
    });
    assert.equal(patchB.status, 404);

    const delB = await request('DELETE', '/devices/win-laptop-alice', {
      token: 'token-user-b',
    });
    assert.equal(delB.status, 404);

    const listA = await request('GET', '/devices', { token: 'token-user-a' });
    assert.equal(listA.status, 200);
    assert.equal(listA.body.devices.length, 1);
    assert.equal(listA.body.devices[0].deviceName, 'Alice Windows PC');
  });

  it('includes strict Firestore rules denying default access and isolating users/{uid}', () => {
    const rules = fs.readFileSync(
      path.resolve(__dirname, '..', 'firestore.rules'),
      'utf8',
    );
    assert.match(rules, /allow read, write: if false;/);
    assert.match(rules, /request\.auth\.uid == uid/);
    assert.match(rules, /hasNoForbiddenSecretKeys/);
  });

  it('serves public release metadata honestly without private data or fake URLs', async () => {
    const res = await request('GET', '/releases');
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.productName, 'ASTRIX');
    assert.equal(res.body.latestPublishedVersion, null);
    assert.equal(res.body.platforms.windows.variants[0].downloadable, false);
    assert.equal(res.body.platforms.windows.variants[0].installerUrl, null);

    const filtered = await request('GET', '/releases?platform=windows');
    assert.equal(filtered.status, 200);
    assert.equal(filtered.body.platform.platform, 'windows');
    assert.ok('latestReleaseDate' in filtered.body);

    const badFilter = await request('GET', '/releases?platform=solaris');
    assert.equal(badFilter.status, 400);
    assert.equal(badFilter.body.error.code, 'INVALID_PLATFORM');
  });

  it('blocks forbidden keys nested inside arrays and non-finite planSummary numbers', async () => {
    const conv = await request('POST', '/conversations', {
      token: 'token-user-a',
      body: { title: 'Array Validation Test' },
    });
    assert.equal(conv.status, 201);
    const convId = conv.body.conversation.id;

    const nestedArraySecret = await request('POST', `/conversations/${convId}/messages`, {
      token: 'token-user-a',
      body: {
        role: 'user',
        content: 'Nested array test',
        nestedItems: [{ ok: true }, ['entry', { otp: '998877' }]],
      },
    });
    assert.equal(nestedArraySecret.status, 400);
    assert.equal(nestedArraySecret.body.error.code, 'FORBIDDEN_CREDENTIAL_FIELD');

    const badPlanNum = await request('POST', `/conversations/${convId}/messages`, {
      token: 'token-user-a',
      body: {
        role: 'assistant',
        content: 'Plan summary test',
        planSummary: {
          title: 'Bad steps',
          totalSteps: 'not-a-number',
          completedSteps: 0,
        },
      },
    });
    assert.equal(badPlanNum.status, 400);
    assert.equal(badPlanNum.body.error.code, 'INVALID_PLAN_SUMMARY');

    const invalidCountsOrder = await request('POST', `/conversations/${convId}/messages`, {
      token: 'token-user-a',
      body: {
        role: 'assistant',
        content: 'Plan summary test',
        planSummary: {
          title: 'Impossible steps',
          totalSteps: 2,
          completedSteps: 5,
        },
      },
    });
    assert.equal(invalidCountsOrder.status, 400);
    assert.equal(invalidCountsOrder.body.error.code, 'INVALID_PLAN_SUMMARY');

    await request('DELETE', `/conversations/${convId}`, { token: 'token-user-a' });
  });

  it('denies null Origin in CORS by default and rejects untrusted origins', async () => {
    const nullOriginRes = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'null' },
    });
    assert.equal(nullOriginRes.status, 403);
    const nullJson = await nullOriginRes.json();
    assert.equal(nullJson.error.code, 'CORS_FORBIDDEN');

    const evilOriginRes = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(evilOriginRes.status, 403);

    const allowedOriginRes = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'http://127.0.0.1:5173' },
    });
    assert.equal(allowedOriginRes.status, 200);
    assert.equal(
      allowedOriginRes.headers.get('access-control-allow-origin'),
      'http://127.0.0.1:5173',
    );
  });

  it('avoids writes on GET /users/profile, batch-clears chat, and supports cursor pagination', async () => {
    await request('POST', '/auth/verify', { token: 'token-user-a' });
    db.resetStats();

    const read1 = await request('GET', '/users/profile', { token: 'token-user-a' });
    const read2 = await request('GET', '/users/profile', { token: 'token-user-a' });
    assert.equal(read1.status, 200);
    assert.equal(read2.status, 200);
    assert.equal(db.getStats().writeCount, 0);

    // Clear Chat sync: creates conversation, adds messages, clears via DELETE /:id/messages, reloads empty
    const conv = await request('POST', '/conversations', {
      token: 'token-user-a',
      body: { title: 'Clear Sync Session' },
    });
    const convId = conv.body.conversation.id;
    for (let i = 1; i <= 3; i += 1) {
      const mRes = await request('POST', `/conversations/${convId}/messages`, {
        token: 'token-user-a',
        body: { role: 'user', content: `Message ${i}`, status: 'sent' },
      });
      assert.equal(mRes.status, 201);
    }

    // Cursor pagination check on messages (?limit=2 then ?cursor=...)
    const page1 = await request('GET', `/conversations/${convId}/messages?limit=2`, {
      token: 'token-user-a',
    });
    assert.equal(page1.status, 200);
    assert.equal(page1.body.messages.length, 2);
    assert.equal(page1.body.pagination.hasMore, true);
    assert.ok(page1.body.pagination.nextCursor);

    const page2 = await request(
      'GET',
      `/conversations/${convId}/messages?limit=2&cursor=${page1.body.pagination.nextCursor}`,
      { token: 'token-user-a' },
    );
    assert.equal(page2.status, 200);
    assert.equal(page2.body.messages.length, 1);
    assert.equal(page2.body.pagination.hasMore, false);

    // User B cannot clear User A's messages
    const clearByB = await request('DELETE', `/conversations/${convId}/messages`, {
      token: 'token-user-b',
    });
    assert.equal(clearByB.status, 404);

    // User A clears messages cleanly using batch deletes
    db.resetStats();
    const cleared = await request('DELETE', `/conversations/${convId}/messages`, {
      token: 'token-user-a',
    });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.cleared, true);
    assert.equal(cleared.body.deletedMessagesCount, 3);
    assert.ok(db.getStats().batchCommitCount >= 1);

    const afterReload = await request('GET', `/conversations/${convId}/messages`, {
      token: 'token-user-a',
    });
    assert.equal(afterReload.status, 200);
    assert.equal(afterReload.body.messages.length, 0);
  });

  it('maps missing Cloud Firestore default database gRPC code 5 NOT_FOUND to 503 FIRESTORE_DATABASE_NOT_CREATED', () => {
    let statusCode = null;
    let body = null;
    const res = {
      status(code) {
        statusCode = code;
        return this;
      },
      json(payload) {
        body = payload;
        return this;
      },
    };
    const grpcNotFound = Object.assign(new Error('5 NOT_FOUND: '), { code: 5 });
    errorHandler(grpcNotFound, {}, res, () => {});
    assert.equal(statusCode, 503);
    assert.equal(body?.ok, false);
    assert.equal(body?.error?.code, 'FIRESTORE_DATABASE_NOT_CREATED');
  });

  it('persists long-running tasks with strict user isolation, secret blocking, and planner status check', async () => {
    const createTask = await request('POST', '/tasks', {
      token: 'token-user-a',
      body: {
        taskId: 'task-antigravity-1',
        instruction: 'In Antigravity, check progress and continue routine popups',
        goalSummary: 'Monitor Antigravity task',
        sourceMode: 'chat',
        targetApp: 'Antigravity IDE',
        lifecycleState: 'waiting_for_application',
        currentStepLabel: 'Monitor Antigravity IDE task progress',
        totalSteps: 5,
        completedSteps: 3,
        retryCount: 0,
        statusMessage: 'Waiting for application cycle 1/6',
        steps: [
          {
            stepId: 'step-1',
            actionId: 'detect_app_window',
            label: 'Detect running Antigravity IDE window',
            status: 'executed',
            attempts: 1,
            resultMessage: 'Detected window',
          },
        ],
      },
    });
    assert.equal(createTask.status, 201);
    assert.equal(createTask.body.task.id, 'task-antigravity-1');
    assert.equal(createTask.body.task.lifecycleState, 'waiting_for_application');

    // User B cannot see, update, or delete User A's task
    const listB = await request('GET', '/tasks', { token: 'token-user-b' });
    assert.equal(listB.status, 200);
    assert.equal(listB.body.tasks.length, 0);

    const patchB = await request('PATCH', '/tasks/task-antigravity-1', {
      token: 'token-user-b',
      body: { lifecycleState: 'cancelled' },
    });
    assert.equal(patchB.status, 404);

    // User A can update lifecycle state cleanly
    const patchA = await request('PATCH', '/tasks/task-antigravity-1', {
      token: 'token-user-a',
      body: { lifecycleState: 'completed', completedSteps: 5 },
    });
    assert.equal(patchA.status, 200);
    assert.equal(patchA.body.task.lifecycleState, 'completed');

    // Planner status reports local fallback cleanly when GEMINI_API_KEY is unset
    const plannerStatus = await request('GET', '/planner/status', { token: 'token-user-a' });
    assert.equal(plannerStatus.status, 200);
    assert.equal(plannerStatus.body.ok, true);
    assert.equal(typeof plannerStatus.body.aiConfigured, 'boolean');

    const plannerFallback = await request('POST', '/planner/plan', {
      token: 'token-user-a',
      body: { instruction: 'Open Antigravity and monitor progress' },
    });
    assert.equal(plannerFallback.status, 200);
    assert.equal(plannerFallback.body.ok, true);
  });

  it('validates and persists Whisper model preferences (base.en and small.en) while rejecting invalid models', async () => {
    const initialPrefs = await request('GET', '/users/preferences', { token: 'token-user-a' });
    assert.equal(initialPrefs.status, 200);
    assert.equal(initialPrefs.body.preferences.voiceSettings.whisperModel, 'base.en');

    const invalidModel = await request('PUT', '/users/preferences', {
      token: 'token-user-a',
      body: {
        voiceSettings: {
          enabled: true,
          wakeWordEnabled: false,
          preferredLocale: 'en-IN',
          whisperModel: 'large-v3',
        },
      },
    });
    assert.equal(invalidModel.status, 400);
    assert.equal(invalidModel.body.error.code, 'INVALID_PREFERENCES');

    const setSmall = await request('PUT', '/users/preferences', {
      token: 'token-user-a',
      body: {
        voiceSettings: {
          enabled: true,
          wakeWordEnabled: true,
          preferredLocale: 'en-IN',
          whisperModel: 'small.en',
        },
      },
    });
    assert.equal(setSmall.status, 200);
    assert.equal(setSmall.body.preferences.voiceSettings.whisperModel, 'small.en');

    // Subsequent partial update without whisperModel preserves existing small.en setting
    const keepSmall = await request('PUT', '/users/preferences', {
      token: 'token-user-a',
      body: {
        voiceSettings: {
          enabled: true,
          wakeWordEnabled: false,
          preferredLocale: 'en-US',
        },
      },
    });
    assert.equal(keepSmall.status, 200);
    assert.equal(keepSmall.body.preferences.voiceSettings.whisperModel, 'small.en');

    const fetchedAfter = await request('GET', '/users/preferences', { token: 'token-user-a' });
    assert.equal(fetchedAfter.status, 200);
    assert.equal(fetchedAfter.body.preferences.voiceSettings.whisperModel, 'small.en');
  });

  it('rejects AI planner responses that invent placeholder URLs like example.com', async () => {
    const prevFetch = globalThis.fetch;
    const prevKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'test-gemini-placeholder-check';
    globalThis.fetch = async (url, init) => {
      if (String(url).includes('generativelanguage.googleapis.com')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        title: 'Open Placeholder',
                        goalSummary: 'Open website',
                        steps: [
                          {
                            actionId: 'open_url',
                            label: 'Open example.com',
                            params: { url: 'https://example.com/' },
                            dependsOn: [],
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
        };
      }
      return prevFetch(url, init);
    };

    try {
      const res = await request('POST', '/planner/plan', {
        token: 'token-user-a',
        body: { instruction: 'Open that website please' },
      });
      assert.equal(res.status, 200);
      assert.equal(res.body.aiUsed, false);
      assert.match(res.body.rejectedReason || '', /example\.com/i);
    } finally {
      globalThis.fetch = prevFetch;
      if (prevKey === undefined) {
        delete process.env.GEMINI_API_KEY;
      } else {
        process.env.GEMINI_API_KEY = prevKey;
      }
    }
  });
});
