const { loadConfig } = require('./config/env');
const { initializeFirebaseAdmin } = require('./config/firebaseAdmin');
const { createApp } = require('./app');

const config = loadConfig();
const firebaseState = initializeFirebaseAdmin(config);

if (!firebaseState.configured) {
  console.warn('[backend] Warning:', firebaseState.reason);
} else {
  console.log('[backend] Firebase Admin SDK initialized.');
}

const app = createApp({ config, firebaseState });

app.listen(config.port, '127.0.0.1', () => {
  console.log(`[backend] Personal AI Assistant API listening on http://127.0.0.1:${config.port}`);
});
