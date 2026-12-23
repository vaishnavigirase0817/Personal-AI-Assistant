const express = require('express');
const {
  validateDeviceRegister,
  validateDeviceUpdate,
  validateSafeId,
} = require('../middleware/validate');

function createDeviceRoutes({ requireAuth, sensitiveLimiter, firestoreService }) {
  const router = express.Router();

  router.post('/', sensitiveLimiter, requireAuth, async (req, res, next) => {
    try {
      const payload = validateDeviceRegister(req.body);
      const device = await firestoreService.registerDevice(req.user.uid, payload);
      res.status(201).json({ ok: true, device });
    } catch (error) {
      next(error);
    }
  });

  router.get('/', requireAuth, async (req, res, next) => {
    try {
      const devices = await firestoreService.listDevices(req.user.uid);
      res.json({ ok: true, devices });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/:deviceId', requireAuth, async (req, res, next) => {
    try {
      const deviceId = validateSafeId(req.params.deviceId, 'deviceId');
      const updates = validateDeviceUpdate(req.body);
      const device = await firestoreService.updateDevice(req.user.uid, deviceId, updates);
      res.json({ ok: true, device });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/:deviceId', sensitiveLimiter, requireAuth, async (req, res, next) => {
    try {
      const deviceId = validateSafeId(req.params.deviceId, 'deviceId');
      const result = await firestoreService.unregisterDevice(req.user.uid, deviceId);
      res.json({ ok: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

module.exports = { createDeviceRoutes };
