const ALLOWED_BACKEND_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

const ALLOWED_BACKEND_PATH_PREFIXES = [
  '/health',
  '/releases',
  '/auth/',
  '/users/',
  '/conversations',
  '/tasks',
  '/devices',
  '/planner',
];

function isPublicBackendRoute(method, rawPath) {
  const pathOnly = rawPath.split('?')[0];
  if (method === 'GET' && (pathOnly === '/health' || pathOnly === '/releases')) {
    return true;
  }
  if (method === 'POST' && pathOnly === '/auth/verify') {
    return true;
  }
  return false;
}

function authorizeBackendRequest({ senderAuthorized, payload, sessionAuth }) {
  if (!senderAuthorized) {
    return {
      allowed: false,
      isPublic: false,
      response: {
        ok: false,
        status: 403,
        networkError: false,
        json: { error: { code: 'FORBIDDEN', message: 'Unauthorized IPC sender.' } },
      },
    };
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {
      allowed: false,
      isPublic: false,
      response: {
        ok: false,
        status: 400,
        networkError: false,
        json: { error: { code: 'INVALID_REQUEST', message: 'Invalid backend request payload.' } },
      },
    };
  }

  const method = typeof payload.method === 'string' ? payload.method.toUpperCase() : 'GET';
  if (!ALLOWED_BACKEND_METHODS.has(method)) {
    return {
      allowed: false,
      isPublic: false,
      response: {
        ok: false,
        status: 400,
        networkError: false,
        json: { error: { code: 'INVALID_METHOD', message: 'Unsupported HTTP method.' } },
      },
    };
  }

  const rawPath = typeof payload.pathSuffix === 'string' ? payload.pathSuffix.trim() : '';
  if (
    !rawPath.startsWith('/') ||
    rawPath.includes('://') ||
    rawPath.includes('..') ||
    !ALLOWED_BACKEND_PATH_PREFIXES.some((prefix) => rawPath.startsWith(prefix))
  ) {
    return {
      allowed: false,
      isPublic: false,
      response: {
        ok: false,
        status: 400,
        networkError: false,
        json: { error: { code: 'INVALID_PATH', message: 'Unallowlisted backend API route.' } },
      },
    };
  }

  const token = typeof payload.token === 'string' ? payload.token.trim() : '';
  const isPublic = isPublicBackendRoute(method, rawPath);

  if (!isPublic) {
    const sessionCheck = sessionAuth.requireAuthorizedSession();
    if (!sessionCheck.authorized) {
      return {
        allowed: false,
        isPublic: false,
        response: {
          ok: false,
          status: 401,
          networkError: false,
          json: { error: { code: 'SESSION_LOCKED', message: sessionCheck.reason } },
        },
      };
    }

    if (!token) {
      return {
        allowed: false,
        isPublic: false,
        response: {
          ok: false,
          status: 401,
          networkError: false,
          json: {
            error: {
              code: 'MISSING_AUTH_TOKEN',
              message: 'Protected backend requests require a valid Firebase ID token.',
            },
          },
        },
      };
    }
  } else if (method === 'POST' && rawPath.split('?')[0] === '/auth/verify' && !token) {
    return {
      allowed: false,
      isPublic: true,
      response: {
        ok: false,
        status: 401,
        networkError: false,
        json: {
          error: {
            code: 'MISSING_AUTH_TOKEN',
            message: 'Authentication verification requires a valid Firebase ID token.',
          },
        },
      },
    };
  }

  return {
    allowed: true,
    isPublic,
    method,
    rawPath,
    token,
  };
}

function requireUnlockedIpcSession(senderAuthorized, sessionAuth) {
  if (!senderAuthorized) {
    return { ok: false, reason: 'Unauthorized IPC sender.' };
  }
  const sessionCheck = sessionAuth.requireAuthorizedSession();
  if (!sessionCheck.authorized) {
    return { ok: false, reason: sessionCheck.reason };
  }
  return { ok: true, session: sessionCheck.session };
}

module.exports = {
  ALLOWED_BACKEND_METHODS,
  ALLOWED_BACKEND_PATH_PREFIXES,
  authorizeBackendRequest,
  isPublicBackendRoute,
  requireUnlockedIpcSession,
};
