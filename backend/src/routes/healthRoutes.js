const express = require('express');

function createHealthRoutes({ isFirebaseConfigured }) {
  const router = express.Router();

  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'personal-ai-assistant-backend',
      firebaseConfigured: Boolean(isFirebaseConfigured()),
      timestamp: new Date().toISOString(),
    });
  });

  return router;
}

module.exports = { createHealthRoutes };
