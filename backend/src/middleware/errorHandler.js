const { ApiError } = require('./validate');

function notFoundHandler(_req, res) {
  res.status(404).json({
    ok: false,
    error: {
      code: 'NOT_FOUND',
      message: 'API endpoint not found.',
    },
  });
}

function errorHandler(err, _req, res, _next) {
  if (err instanceof ApiError) {
    return res.status(err.statusCode).json({
      ok: false,
      error: {
        code: err.code,
        message: err.message,
      },
    });
  }

  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({
      ok: false,
      error: {
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body.',
      },
    });
  }

  if (err && err.message === 'CORS_ORIGIN_DENIED') {
    return res.status(403).json({
      ok: false,
      error: {
        code: 'CORS_FORBIDDEN',
        message: 'Origin is not permitted by CORS policy.',
      },
    });
  }

  // Never log raw request headers or tokens in error output.
  console.error('[backend] Unexpected error:', err && err.message ? err.message : err);
  return res.status(500).json({
    ok: false,
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected server error occurred.',
    },
  });
}

module.exports = { errorHandler, notFoundHandler };
