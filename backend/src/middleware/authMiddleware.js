const { ApiError } = require('./validate');

function createAuthMiddleware(getAuth) {
  return async function requireAuth(req, _res, next) {
    const authClient = getAuth();
    if (!authClient) {
      return next(
        new ApiError(
          503,
          'FIREBASE_NOT_CONFIGURED',
          'Authentication service is not configured on the server.',
        ),
      );
    }

    const authHeader = req.headers.authorization;
    if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      return next(
        new ApiError(401, 'MISSING_TOKEN', 'Authorization Bearer token is required.'),
      );
    }

    const idToken = authHeader.slice('Bearer '.length).trim();
    if (!idToken || idToken.length > 8192) {
      return next(new ApiError(401, 'INVALID_TOKEN', 'Invalid Bearer token format.'));
    }

    try {
      const decoded = await authClient.verifyIdToken(idToken, true);
      if (!decoded || typeof decoded.uid !== 'string' || !decoded.uid) {
        return next(new ApiError(401, 'INVALID_TOKEN', 'Verified token lacks a valid uid.'));
      }

      // Derive identity strictly from verified token, never from request body/params.
      req.user = Object.freeze({
        uid: decoded.uid,
        email: typeof decoded.email === 'string' ? decoded.email : '',
        displayName: typeof decoded.name === 'string' ? decoded.name : '',
        photoURL: typeof decoded.picture === 'string' ? decoded.picture : '',
        emailVerified: Boolean(decoded.email_verified),
      });

      return next();
    } catch (error) {
      const code = error && error.code ? String(error.code) : '';
      if (code === 'auth/id-token-expired' || code === 'auth/id-token-revoked') {
        return next(
          new ApiError(401, 'TOKEN_EXPIRED', 'Session expired or revoked. Please sign in again.'),
        );
      }
      return next(new ApiError(401, 'INVALID_TOKEN', 'Invalid authentication token.'));
    }
  };
}

module.exports = { createAuthMiddleware };
