const fs = require('node:fs');
const admin = require('firebase-admin');

function isConfiguredValue(value, placeholderFragment) {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    !value.includes(placeholderFragment)
  );
}

function initializeFirebaseAdmin(config) {
  if (admin.apps.length > 0) {
    const app = admin.app();
    return {
      configured: true,
      app,
      auth: admin.auth(app),
      db: admin.firestore(app),
      reason: null,
    };
  }

  const credPath = config.googleApplicationCredentials;
  if (credPath && fs.existsSync(credPath)) {
    const app = admin.initializeApp({
      credential: admin.credential.applicationDefault(),
      projectId: isConfiguredValue(config.firebaseProjectId, 'your-firebase-project-id')
        ? config.firebaseProjectId
        : undefined,
    });
    return {
      configured: true,
      app,
      auth: admin.auth(app),
      db: admin.firestore(app),
      reason: null,
    };
  }

  const hasExplicitCert =
    isConfiguredValue(config.firebaseProjectId, 'your-firebase-project-id') &&
    isConfiguredValue(config.firebaseClientEmail, 'your-firebase-project-id') &&
    isConfiguredValue(config.firebasePrivateKey, 'YOUR_PRIVATE_KEY_HERE');

  if (hasExplicitCert) {
    const app = admin.initializeApp({
      credential: admin.credential.cert({
        projectId: config.firebaseProjectId,
        clientEmail: config.firebaseClientEmail,
        privateKey: config.firebasePrivateKey.replace(/\\n/g, '\n'),
      }),
    });
    return {
      configured: true,
      app,
      auth: admin.auth(app),
      db: admin.firestore(app),
      reason: null,
    };
  }

  return {
    configured: false,
    app: null,
    auth: null,
    db: null,
    reason:
      'Firebase Admin credentials are not configured. Set GOOGLE_APPLICATION_CREDENTIALS or FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY in backend/.env.',
  };
}

module.exports = { initializeFirebaseAdmin };
