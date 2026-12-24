const path = require('node:path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env') });

function parseOrigins(raw) {
  if (!raw || typeof raw !== 'string') {
    return [
      'http://127.0.0.1:5173',
      'http://localhost:5173',
      'http://127.0.0.1:5174',
      'http://localhost:5174',
    ];
  }
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function loadConfig() {
  const port = Number(process.env.PORT || 4000);
  return {
    port: Number.isFinite(port) && port > 0 ? port : 4000,
    nodeEnv: process.env.NODE_ENV || 'development',
    corsAllowedOrigins: parseOrigins(process.env.CORS_ALLOWED_ORIGINS),
    corsAllowNullOrigin: process.env.CORS_ALLOW_NULL_ORIGIN === 'true',
    rateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000),
    rateLimitMax: Number(process.env.RATE_LIMIT_MAX || 200),
    authRateLimitMax: Number(process.env.AUTH_RATE_LIMIT_MAX || 40),
    firebaseProjectId: process.env.FIREBASE_PROJECT_ID || '',
    firebaseClientEmail: process.env.FIREBASE_CLIENT_EMAIL || '',
    firebasePrivateKey: process.env.FIREBASE_PRIVATE_KEY || '',
    googleApplicationCredentials: process.env.GOOGLE_APPLICATION_CREDENTIALS || '',
  };
}

module.exports = { loadConfig };
