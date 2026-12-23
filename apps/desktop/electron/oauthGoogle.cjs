const crypto = require('node:crypto');
const http = require('node:http');

function toBase64Url(buffer) {
  return buffer
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function renderCallbackHtml(title, message, isError = false) {
  const accent = isError ? '#b91c1c' : '#0284c7';
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>${title}</title>
    <style>
      body { font-family: 'Segoe UI', sans-serif; background: #f8fafc; color: #0f172a; display: grid; place-items: center; height: 100vh; margin: 0; }
      .card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 28px 32px; max-width: 420px; text-align: center; box-shadow: 0 12px 30px rgba(15, 23, 42, 0.08); }
      h1 { margin: 0 0 10px; font-size: 20px; color: ${accent}; }
      p { margin: 0; font-size: 14px; color: #334155; line-height: 1.5; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${title}</h1>
      <p>${message}</p>
    </div>
  </body>
</html>`;
}

async function startGooglePkceSignIn({ clientId, shell }) {
  if (
    typeof clientId !== 'string' ||
    !clientId.trim() ||
    clientId.includes('your-google-oauth-client-id')
  ) {
    throw new Error(
      'Google Sign-In requires a configured VITE_GOOGLE_OAUTH_CLIENT_ID in apps/desktop/.env.',
    );
  }

  const trimmedClientId = clientId.trim();
  const state = toBase64Url(crypto.randomBytes(24));
  const codeVerifier = toBase64Url(crypto.randomBytes(32));
  const codeChallenge = toBase64Url(crypto.createHash('sha256').update(codeVerifier).digest());

  return new Promise((resolve, reject) => {
    let settled = false;
    let timeoutId = null;

    const server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        if (reqUrl.pathname !== '/oauth/callback') {
          res.writeHead(404, { 'Content-Type': 'text/plain' });
          res.end('Not found');
          return;
        }

        const errorParam = reqUrl.searchParams.get('error');
        const returnedState = reqUrl.searchParams.get('state');
        const code = reqUrl.searchParams.get('code');

        if (errorParam) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            renderCallbackHtml(
              'Google Sign-In Cancelled',
              'You can close this tab and return to Personal AI Assistant.',
              true,
            ),
          );
          cleanup();
          if (!settled) {
            settled = true;
            reject(new Error(`Google Sign-In was cancelled or denied (${errorParam}).`));
          }
          return;
        }

        if (!code || returnedState !== state) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            renderCallbackHtml(
              'Invalid OAuth Response',
              'State verification failed. Please close this tab and try again.',
              true,
            ),
          );
          cleanup();
          if (!settled) {
            settled = true;
            reject(new Error('Google OAuth state verification failed.'));
          }
          return;
        }

        const address = server.address();
        const redirectUri = `http://127.0.0.1:${address.port}/oauth/callback`;
        const tokenParams = new URLSearchParams({
          client_id: trimmedClientId,
          code,
          code_verifier: codeVerifier,
          grant_type: 'authorization_code',
          redirect_uri: redirectUri,
        });

        if (process.env.GOOGLE_OAUTH_CLIENT_SECRET) {
          tokenParams.set('client_secret', process.env.GOOGLE_OAUTH_CLIENT_SECRET);
        }

        const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: tokenParams.toString(),
        });

        const tokenJson = await tokenRes.json();
        if (!tokenRes.ok || !tokenJson.id_token) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            renderCallbackHtml(
              'Sign-In Failed',
              'Could not complete Google token exchange. Return to Personal AI Assistant for details.',
              true,
            ),
          );
          cleanup();
          if (!settled) {
            settled = true;
            reject(
              new Error(
                tokenJson.error_description ||
                  tokenJson.error ||
                  'Failed to exchange Google OAuth code for ID token.',
              ),
            );
          }
          return;
        }

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          renderCallbackHtml(
            'Signed In Successfully',
            'You are now authenticated. Close this browser tab and return to Personal AI Assistant.',
          ),
        );

        cleanup();
        if (!settled) {
          settled = true;
          resolve({ idToken: tokenJson.id_token });
        }
      } catch (err) {
        cleanup();
        if (!settled) {
          settled = true;
          reject(err);
        }
      }
    });

    function cleanup() {
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
      try {
        server.close();
      } catch {
        // Ignore close errors
      }
    }

    server.on('error', (err) => {
      cleanup();
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    server.listen(0, '127.0.0.1', async () => {
      const address = server.address();
      const redirectUri = `http://127.0.0.1:${address.port}/oauth/callback`;
      const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      authUrl.searchParams.set('client_id', trimmedClientId);
      authUrl.searchParams.set('redirect_uri', redirectUri);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('scope', 'openid email profile');
      authUrl.searchParams.set('code_challenge', codeChallenge);
      authUrl.searchParams.set('code_challenge_method', 'S256');
      authUrl.searchParams.set('state', state);
      authUrl.searchParams.set('prompt', 'select_account');

      timeoutId = setTimeout(() => {
        cleanup();
        if (!settled) {
          settled = true;
          reject(new Error('Google Sign-In timed out. Please try again.'));
        }
      }, 2 * 60 * 1000);

      try {
        await shell.openExternal(authUrl.toString());
      } catch (err) {
        cleanup();
        if (!settled) {
          settled = true;
          reject(err);
        }
      }
    });
  });
}

module.exports = { startGooglePkceSignIn };
