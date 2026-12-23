const cors = require('cors');
const express = require('express');
const helmet = require('helmet');
const { createAuthMiddleware } = require('./middleware/authMiddleware');
const { errorHandler, notFoundHandler } = require('./middleware/errorHandler');
const { createRateLimiters } = require('./middleware/rateLimiters');
const { createAuthRoutes } = require('./routes/authRoutes');
const { createConversationRoutes } = require('./routes/conversationRoutes');
const { createDeviceRoutes } = require('./routes/deviceRoutes');
const { createHealthRoutes } = require('./routes/healthRoutes');
const { createUserRoutes } = require('./routes/userRoutes');
const { createFirestoreService } = require('./services/firestoreService');

function createApp({ config, firebaseState }) {
  const app = express();
  const allowedOrigins = new Set(config.corsAllowedOrigins || []);

  app.disable('x-powered-by');
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'same-origin' },
    }),
  );

  app.use(
    cors({
      origin(origin, callback) {
        // Allow requests with no Origin header (e.g., packaged Electron file:// or direct server tests)
        // and explicitly allowlisted dev origins.
        if (!origin || origin === 'null' || allowedOrigins.has(origin)) {
          return callback(null, true);
        }
        return callback(new Error('CORS_ORIGIN_DENIED'));
      },
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      credentials: false,
    }),
  );

  app.use(express.json({ limit: '256kb' }));

  const { apiLimiter, sensitiveLimiter } = createRateLimiters(config);
  app.use('/api', apiLimiter);

  const getAuth = () => firebaseState.auth;
  const getDb = () => firebaseState.db;
  const isFirebaseConfigured = () => Boolean(firebaseState.configured && firebaseState.auth && firebaseState.db);

  const requireAuth = createAuthMiddleware(getAuth);
  const firestoreService = createFirestoreService(getDb);

  app.use('/api', createHealthRoutes({ isFirebaseConfigured }));
  app.use('/api/auth', createAuthRoutes({ requireAuth, sensitiveLimiter, firestoreService }));
  app.use('/api/users', createUserRoutes({ requireAuth, firestoreService }));
  app.use('/api/conversations', createConversationRoutes({ requireAuth, firestoreService }));
  app.use(
    '/api/devices',
    createDeviceRoutes({ requireAuth, sensitiveLimiter, firestoreService }),
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
