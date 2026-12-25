const crypto = require('node:crypto');

const DEFAULT_PERMISSIONS = Object.freeze({
  allowSafeActions: true,
  allowWorkspaceFiles: true,
  requireConfirmationForFinancial: true,
  requireConfirmationForAuth: true,
  requireConfirmationForSensitive: true,
});

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

function decodeBase64UrlJson(segment) {
  if (typeof segment !== 'string' || !/^[A-Za-z0-9_-]+$/.test(segment)) {
    throw new Error('Malformed base64url segment.');
  }
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
}

function decodeBase64UrlBuffer(segment) {
  if (typeof segment !== 'string' || !/^[A-Za-z0-9_-]+$/.test(segment)) {
    throw new Error('Malformed base64url segment.');
  }
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  return Buffer.from(padded, 'base64');
}

function parseMaxAgeSeconds(cacheControlHeader) {
  if (typeof cacheControlHeader !== 'string') {
    return 300;
  }
  const match = cacheControlHeader.match(/max-age=(\d+)/i);
  if (!match) {
    return 300;
  }
  const seconds = Number.parseInt(match[1], 10);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 300;
}

function createSessionAuthManager({
  expectedProjectId = '',
  backendApiBaseUrl = '',
  fetchFn = typeof fetch === 'function' ? fetch : null,
  nowFn = () => Date.now(),
} = {}) {
  let activeSession = null;
  let permissionPolicy = { ...DEFAULT_PERMISSIONS };
  const consumedApprovalRequestIds = new Set();
  let cachedCerts = null;
  let certsExpiresAtMs = 0;

  function resetSessionState() {
    activeSession = null;
    permissionPolicy = { ...DEFAULT_PERMISSIONS };
    consumedApprovalRequestIds.clear();
  }

  async function fetchGoogleCerts() {
    const now = nowFn();
    if (cachedCerts && now < certsExpiresAtMs) {
      return cachedCerts;
    }
    if (typeof fetchFn !== 'function') {
      return null;
    }
    const response = await fetchFn(GOOGLE_CERTS_URL, { method: 'GET' });
    if (!response.ok) {
      throw new Error(`Certificate fetch returned HTTP ${response.status}`);
    }
    const certs = await response.json();
    const maxAgeSec = parseMaxAgeSeconds(response.headers?.get?.('cache-control'));
    cachedCerts = certs;
    certsExpiresAtMs = now + maxAgeSec * 1000;
    return certs;
  }

  function validateJwtClaims(payload) {
    const nowSeconds = Math.floor(nowFn() / 1000);
    if (!payload || typeof payload !== 'object') {
      return { valid: false, error: 'Token payload must be a JSON object.' };
    }
    const uid = typeof payload.sub === 'string' && payload.sub.trim() ? payload.sub.trim() : '';
    if (!uid || uid.length > 128) {
      return { valid: false, error: 'Token is missing a valid user subject (sub).' };
    }
    if (typeof payload.aud !== 'string' || !payload.aud.trim()) {
      return { valid: false, error: 'Token is missing audience (aud).' };
    }
    if (expectedProjectId && payload.aud !== expectedProjectId) {
      return { valid: false, error: 'Token audience does not match configured Firebase project.' };
    }
    const expectedIssuer = `https://securetoken.google.com/${payload.aud}`;
    if (payload.iss !== expectedIssuer) {
      return { valid: false, error: 'Token issuer is not an authorized Firebase Secure Token issuer.' };
    }
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSeconds) {
      return { valid: false, error: 'Authentication token has expired.' };
    }
    if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat) || payload.iat > nowSeconds + 300) {
      return { valid: false, error: 'Token issued-at timestamp is invalid.' };
    }
    return { valid: true, uid, expiresAtMs: payload.exp * 1000 };
  }

  function validateJwtStructureAndClaims(idToken) {
    if (typeof idToken !== 'string') {
      return { valid: false, error: 'A valid Firebase ID token is required to unlock device IPC.' };
    }
    const trimmed = idToken.trim();
    if (!trimmed || trimmed.length > 8192) {
      return { valid: false, error: 'A valid Firebase ID token is required to unlock device IPC.' };
    }
    const parts = trimmed.split('.');
    if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) {
      return { valid: false, error: 'Malformed JWT structure.' };
    }

    const [headerB64, payloadB64, sigB64] = parts;
    let header;
    let payload;
    try {
      header = decodeBase64UrlJson(headerB64);
      payload = decodeBase64UrlJson(payloadB64);
    } catch {
      return { valid: false, error: 'Unable to decode token header or payload.' };
    }

    if (!header || typeof header !== 'object' || Array.isArray(header)) {
      return { valid: false, error: 'Token header must be a JSON object.' };
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { valid: false, error: 'Token payload must be a JSON object.' };
    }
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid.trim()) {
      return { valid: false, error: 'Token algorithm or key identifier is unsupported.' };
    }

    const claims = validateJwtClaims(payload);
    if (!claims.valid) {
      return { valid: false, error: claims.error };
    }

    return {
      valid: true,
      trimmed,
      headerB64,
      payloadB64,
      sigB64,
      header,
      payload,
      claims,
    };
  }

  async function verifySignatureWithGoogleCerts(parsedJwt) {
    const { headerB64, payloadB64, sigB64, header, payload, claims } = parsedJwt;

    try {
      const certs = await fetchGoogleCerts();
      if (!certs || typeof certs !== 'object') {
        return {
          verified: false,
          canFallbackToBackend: true,
          error: 'Signing certificates are unavailable for local verification.',
        };
      }
      const certPem = certs[header.kid];
      if (!certPem) {
        return {
          verified: false,
          canFallbackToBackend: false,
          error: 'Signing certificate for token kid was not found.',
        };
      }

      const verifier = crypto.createVerify('RSA-SHA256');
      verifier.update(`${headerB64}.${payloadB64}`);
      verifier.end();
      const signature = decodeBase64UrlBuffer(sigB64);
      if (!verifier.verify(certPem, signature)) {
        return {
          verified: false,
          canFallbackToBackend: false,
          error: 'Token cryptographic signature verification failed.',
        };
      }

      return {
        verified: true,
        uid: claims.uid,
        email: typeof payload.email === 'string' ? payload.email : '',
        expiresAtMs: claims.expiresAtMs,
        verifiedVia: 'firebase_x509',
      };
    } catch (error) {
      return {
        verified: false,
        canFallbackToBackend: true,
        error: error.message || 'Certificate verification failed.',
      };
    }
  }

  async function verifyWithBackend(parsedJwt) {
    if (!backendApiBaseUrl || typeof fetchFn !== 'function') {
      return { verified: false, error: 'Backend verification URL is unavailable.' };
    }
    const { trimmed, payload, claims } = parsedJwt;
    try {
      const cleanBase = backendApiBaseUrl.replace(/\/+$/, '');
      const response = await fetchFn(`${cleanBase}/auth/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${trimmed}`,
        },
      });
      if (!response.ok) {
        return { verified: false, error: `Backend rejected token with HTTP ${response.status}.` };
      }
      const json = await response.json();
      const uid = json?.profile?.uid;
      if (!json?.ok || typeof uid !== 'string' || !uid || uid !== claims.uid) {
        return { verified: false, error: 'Backend verification response did not return a matching uid.' };
      }

      return {
        verified: true,
        uid,
        email: typeof json.profile.email === 'string' ? json.profile.email : (typeof payload.email === 'string' ? payload.email : ''),
        expiresAtMs: claims.expiresAtMs,
        verifiedVia: 'backend_api',
      };
    } catch (error) {
      return { verified: false, error: error.message || 'Backend auth verification request failed.' };
    }
  }

  async function authorizeWithIdToken(idToken) {
    const parsedJwt = validateJwtStructureAndClaims(idToken);
    if (!parsedJwt.valid) {
      resetSessionState();
      return {
        ok: false,
        error: parsedJwt.error || 'A valid Firebase ID token is required to unlock device IPC.',
      };
    }

    let result = await verifySignatureWithGoogleCerts(parsedJwt);
    if (!result.verified && result.canFallbackToBackend) {
      result = await verifyWithBackend(parsedJwt);
    }

    if (!result.verified) {
      resetSessionState();
      return {
        ok: false,
        error: result.error || 'Could not verify authentication session in Electron main process.',
      };
    }

    if (!activeSession || activeSession.uid !== result.uid) {
      permissionPolicy = { ...DEFAULT_PERMISSIONS };
      consumedApprovalRequestIds.clear();
    }

    activeSession = {
      uid: result.uid,
      email: result.email || '',
      expiresAtMs: result.expiresAtMs,
      verifiedVia: result.verifiedVia,
      authorizedAt: new Date(nowFn()).toISOString(),
    };

    return {
      ok: true,
      uid: activeSession.uid,
      expiresAtMs: activeSession.expiresAtMs,
      verifiedVia: activeSession.verifiedVia,
    };
  }

  function clearSession() {
    resetSessionState();
    return {
      ok: true,
      locked: true,
      permissions: { ...permissionPolicy },
    };
  }

  function requireAuthorizedSession() {
    if (!activeSession) {
      return {
        authorized: false,
        reason: 'Device execution is locked until an authenticated user session is verified in Electron.',
      };
    }
    if (nowFn() >= activeSession.expiresAtMs) {
      resetSessionState();
      return {
        authorized: false,
        reason: 'Authenticated device session has expired; permissions have been reset. Please sign in again.',
      };
    }
    return { authorized: true, session: { ...activeSession } };
  }

  function getPermissions() {
    return { ...permissionPolicy };
  }

  function updatePermissions(rawPermissions) {
    const sessionCheck = requireAuthorizedSession();
    if (!sessionCheck.authorized) {
      throw new Error(sessionCheck.reason);
    }
    if (!rawPermissions || typeof rawPermissions !== 'object' || Array.isArray(rawPermissions)) {
      throw new Error('Invalid permissions payload.');
    }

    permissionPolicy = {
      allowSafeActions:
        typeof rawPermissions.allowSafeActions === 'boolean'
          ? rawPermissions.allowSafeActions
          : permissionPolicy.allowSafeActions,
      allowWorkspaceFiles:
        typeof rawPermissions.allowWorkspaceFiles === 'boolean'
          ? rawPermissions.allowWorkspaceFiles
          : permissionPolicy.allowWorkspaceFiles,
      requireConfirmationForFinancial: true,
      requireConfirmationForAuth: true,
      requireConfirmationForSensitive: true,
    };

    return { ...permissionPolicy };
  }

  function getSessionStatus() {
    const auth = requireAuthorizedSession();
    if (!auth.authorized) {
      return { authenticated: false, uid: null };
    }
    return {
      authenticated: true,
      uid: auth.session.uid,
      expiresAtMs: auth.session.expiresAtMs,
      verifiedVia: auth.session.verifiedVia,
    };
  }

  return {
    authorizeWithIdToken,
    clearSession,
    consumedApprovalRequestIds,
    getPermissions,
    getSessionStatus,
    requireAuthorizedSession,
    updatePermissions,
  };
}

module.exports = {
  DEFAULT_PERMISSIONS,
  createSessionAuthManager,
};
