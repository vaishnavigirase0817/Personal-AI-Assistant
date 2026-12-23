const express = require('express');

function createAuthRoutes({ requireAuth, sensitiveLimiter, firestoreService }) {
  const router = express.Router();

  router.post('/verify', sensitiveLimiter, requireAuth, async (req, res, next) => {
    try {
      const profile = await firestoreService.verifyAndSyncUserProfile(req.user.uid, req.user);
      res.json({
        ok: true,
        user: req.user,
        profile,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/me', requireAuth, async (req, res, next) => {
    try {
      const profile = await firestoreService.getUserProfile(req.user.uid, req.user);
      res.json({
        ok: true,
        user: req.user,
        profile,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

module.exports = { createAuthRoutes };
