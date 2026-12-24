import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { buildExecutionPlan } from '../src/data/taskPlanner.js';

const require = createRequire(import.meta.url);
const { createSessionAuthManager } = require('../electron/sessionAuth.cjs');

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

describe('Task Planner Safety Regression Tests', () => {
  it('requests clarification instead of inventing silent defaults for payments, banks, or logins', () => {
    const missingPayDetails = buildExecutionPlan('Pay Rahul');
    assert.equal(missingPayDetails.kind, 'clarification');
    assert.equal(missingPayDetails.steps.length, 0);

    const digitInRecipient = buildExecutionPlan('Pay Rahul2 via PhonePe');
    assert.equal(digitInRecipient.kind, 'clarification');
    assert.equal(digitInRecipient.steps.length, 0);

    const missingServicePay = buildExecutionPlan('Pay 500 to Rahul');
    assert.equal(missingServicePay.kind, 'clarification');
    assert.equal(missingServicePay.steps.length, 0);

    const vagueBank = buildExecutionPlan('Open my banking app');
    assert.equal(vagueBank.kind, 'clarification');
    assert.equal(vagueBank.steps.length, 0);

    const vagueLogin = buildExecutionPlan('Log in to my account');
    assert.equal(vagueLogin.kind, 'clarification');
    assert.equal(vagueLogin.steps.length, 0);
  });

  it('builds confirmed sensitive plans when payment, financial, and auth details are explicit', () => {
    const explicitPay = buildExecutionPlan('Pay Rs 250 to Rahul via PhonePe');
    assert.equal(explicitPay.kind, 'plan');
    assert.equal(explicitPay.steps.length, 1);
    assert.equal(explicitPay.steps[0].actionId, 'initiate_payment');
    assert.equal(explicitPay.steps[0].params.amount, 250);
    assert.equal(explicitPay.steps[0].params.serviceId, 'phonepe');
    assert.equal(explicitPay.steps[0].params.recipient, 'Rahul');
    assert.equal(explicitPay.steps[0].requiresConfirmation, true);

    const explicitFin = buildExecutionPlan('Open Google Pay');
    assert.equal(explicitFin.kind, 'plan');
    assert.equal(explicitFin.steps[0].actionId, 'open_financial_app');
    assert.equal(explicitFin.steps[0].params.serviceId, 'googlepay');
    assert.equal(explicitFin.steps[0].requiresConfirmation, true);

    const explicitGpayPay = buildExecutionPlan('Pay Rs 250 to Rahul via Google Pay');
    assert.equal(explicitGpayPay.kind, 'plan');
    assert.equal(explicitGpayPay.steps[0].actionId, 'initiate_payment');
    assert.equal(explicitGpayPay.steps[0].params.serviceId, 'googlepay');
    assert.equal(explicitGpayPay.steps[0].params.amount, 250);
    assert.equal(explicitGpayPay.steps[0].params.recipient, 'Rahul');

    const explicitAuth = buildExecutionPlan('Sign in to GitHub');
    assert.equal(explicitAuth.kind, 'plan');
    assert.equal(explicitAuth.steps[0].actionId, 'auth_action');
    assert.equal(explicitAuth.steps[0].params.targetId, 'github');
    assert.equal(explicitAuth.steps[0].requiresConfirmation, true);
  });
});

describe('Electron Main-Process Session Authorization Tests', () => {
  it('locks device IPC by default, validates JWT cryptographically, and resets on logout/expiry', async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    let fakeNowMs = 1_800_000_000_000;
    const manager = createSessionAuthManager({
      expectedProjectId: 'astrix-test-proj',
      nowFn: () => fakeNowMs,
      fetchFn: async () => ({
        ok: true,
        headers: { get: () => 'max-age=300' },
        json: async () => ({ 'test-kid-1': publicKey }),
      }),
    });

    // Starts locked
    assert.equal(manager.requireAuthorizedSession().authorized, false);
    assert.throws(() => manager.updatePermissions({ allowSafeActions: false }), /locked/i);

    // Rejects wrong audience
    const wrongAudToken = createSignedJwt({
      header: { alg: 'RS256', kid: 'test-kid-1' },
      payload: {
        sub: 'user-1',
        aud: 'other-project',
        iss: 'https://securetoken.google.com/other-project',
        iat: Math.floor(fakeNowMs / 1000) - 10,
        exp: Math.floor(fakeNowMs / 1000) + 600,
      },
      privateKey,
    });
    const wrongAudRes = await manager.authorizeWithIdToken(wrongAudToken);
    assert.equal(wrongAudRes.ok, false);
    assert.equal(manager.requireAuthorizedSession().authorized, false);

    // Rejects tampered signature
    const validToken = createSignedJwt({
      header: { alg: 'RS256', kid: 'test-kid-1' },
      payload: {
        sub: 'user-alice',
        email: 'alice@example.com',
        aud: 'astrix-test-proj',
        iss: 'https://securetoken.google.com/astrix-test-proj',
        iat: Math.floor(fakeNowMs / 1000) - 10,
        exp: Math.floor(fakeNowMs / 1000) + 600,
      },
      privateKey,
    });
    const tampered = `${validToken.slice(0, -4)}AAAA`;
    const tamperedRes = await manager.authorizeWithIdToken(tampered);
    assert.equal(tamperedRes.ok, false);

    // Accepts valid signature and allows session-scoped permission update while keeping sensitive confirmation locked true
    const authOk = await manager.authorizeWithIdToken(validToken);
    assert.equal(authOk.ok, true);
    assert.equal(authOk.uid, 'user-alice');
    assert.equal(manager.requireAuthorizedSession().authorized, true);

    const updatedPerms = manager.updatePermissions({
      allowSafeActions: false,
      requireConfirmationForFinancial: false,
      requireConfirmationForSensitive: false,
    });
    assert.equal(updatedPerms.allowSafeActions, false);
    assert.equal(updatedPerms.requireConfirmationForFinancial, true);
    assert.equal(updatedPerms.requireConfirmationForAuth, true);
    assert.equal(updatedPerms.requireConfirmationForSensitive, true);

    // Logout resets permissions and locks session
    manager.consumedApprovalRequestIds.add('req-test-1');
    const cleared = manager.clearSession();
    assert.equal(cleared.locked, true);
    assert.equal(cleared.permissions.allowSafeActions, true);
    assert.equal(manager.consumedApprovalRequestIds.size, 0);
    assert.equal(manager.requireAuthorizedSession().authorized, false);

    // Session expiration automatically locks and resets permissions
    await manager.authorizeWithIdToken(validToken);
    manager.updatePermissions({ allowSafeActions: false });
    fakeNowMs += 700 * 1000;
    const expiredCheck = manager.requireAuthorizedSession();
    assert.equal(expiredCheck.authorized, false);
    assert.equal(manager.getPermissions().allowSafeActions, true);
  });
});
