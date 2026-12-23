const express = require('express');
const { validatePreferencesUpdate, validateProfileUpdate } = require('../middleware/validate');

function createUserRoutes({ requireAuth, firestoreService }) {
  const router = express.Router();

  router.get('/profile', requireAuth, async (req, res, next) => {
    try {
      const profile = await firestoreService.getUserProfile(req.user.uid, req.user);
      res.json({ ok: true, profile });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/profile', requireAuth, async (req, res, next) => {
    try {
      const updates = validateProfileUpdate(req.body);
      const profile = await firestoreService.updateUserProfile(req.user.uid, req.user, updates);
      res.json({ ok: true, profile });
    } catch (error) {
      next(error);
    }
  });

  router.get('/preferences', requireAuth, async (req, res, next) => {
    try {
      const preferences = await firestoreService.getUserPreferences(req.user.uid);
      res.json({ ok: true, preferences });
    } catch (error) {
      next(error);
    }
  });

  router.put('/preferences', requireAuth, async (req, res, next) => {
    try {
      const updates = validatePreferencesUpdate(req.body);
      const preferences = await firestoreService.updateUserPreferences(req.user.uid, updates);
      res.json({ ok: true, preferences });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

module.exports = { createUserRoutes };
