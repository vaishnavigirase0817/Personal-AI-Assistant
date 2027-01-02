import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startGooglePkceSignIn } = require('../electron/oauthGoogle.cjs');

test('Google OAuth PKCE token exchange includes client_secret when configured and surfaces safe error when missing', async () => {
  let capturedBody = '';
  const mockShell = {
    openExternal: async (authUrlString) => {
      const authUrl = new URL(authUrlString);
      const redirectUri = authUrl.searchParams.get('redirect_uri');
      const state = authUrl.searchParams.get('state');
      const callbackUrl = new URL(redirectUri);
      callbackUrl.searchParams.set('code', 'mock_auth_code');
      callbackUrl.searchParams.set('state', state);
      await fetch(callbackUrl.toString());
    },
  };

  const result = await startGooglePkceSignIn({
    clientId: '566126208150-osh75rpdh8barmcpabe030r0ruq9lojt.apps.googleusercontent.com',
    clientSecret: 'test-desktop-secret-value',
    shell: mockShell,
    fetchImpl: async (_url, options) => {
      capturedBody = String(options?.body || '');
      return {
        ok: true,
        status: 200,
        json: async () => ({ id_token: 'mock.id.token' }),
      };
    },
  });

  assert.equal(result.idToken, 'mock.id.token');
  const params = new URLSearchParams(capturedBody);
  assert.equal(params.get('client_secret'), 'test-desktop-secret-value');
  assert.equal(params.get('grant_type'), 'authorization_code');
  assert.ok(params.get('code_verifier'));

  await assert.rejects(
    () =>
      startGooglePkceSignIn({
        clientId: '566126208150-osh75rpdh8barmcpabe030r0ruq9lojt.apps.googleusercontent.com',
        clientSecret: '',
        shell: mockShell,
        fetchImpl: async () => ({
          ok: false,
          status: 400,
          json: async () => ({
            error: 'invalid_request',
            error_description: 'client_secret is missing.',
          }),
        }),
      }),
    /GOOGLE_OAUTH_CLIENT_SECRET/,
  );
});
