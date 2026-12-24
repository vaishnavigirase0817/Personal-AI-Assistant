const express = require('express');
const {
  validatePaginationQuery,
  validateSafeId,
  validateTaskCreateOrUpsert,
  validateTaskUpdate,
} = require('../middleware/validate');

function createTaskRoutes({ requireAuth, firestoreService }) {
  const router = express.Router();

  router.get('/', requireAuth, async (req, res, next) => {
    try {
      const pageOpts = validatePaginationQuery(req.query, { defaultLimit: 50, maxLimit: 100 });
      const { items, pagination } = await firestoreService.listTasks(req.user.uid, pageOpts);
      res.json({ ok: true, tasks: items, pagination });
    } catch (error) {
      next(error);
    }
  });

  router.post('/', requireAuth, async (req, res, next) => {
    try {
      const payload = validateTaskCreateOrUpsert(req.body);
      const task = await firestoreService.upsertTask(req.user.uid, payload);
      res.status(201).json({ ok: true, task });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/:taskId', requireAuth, async (req, res, next) => {
    try {
      const taskId = validateSafeId(req.params.taskId, 'taskId');
      const updates = validateTaskUpdate(req.body);
      const task = await firestoreService.updateTask(req.user.uid, taskId, updates);
      res.json({ ok: true, task });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/:taskId', requireAuth, async (req, res, next) => {
    try {
      const taskId = validateSafeId(req.params.taskId, 'taskId');
      const result = await firestoreService.deleteTask(req.user.uid, taskId);
      res.json({ ok: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

module.exports = { createTaskRoutes };
