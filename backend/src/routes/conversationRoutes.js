const express = require('express');
const {
  validateConversationCreate,
  validateMessageCreate,
  validateSafeId,
} = require('../middleware/validate');

function createConversationRoutes({ requireAuth, firestoreService }) {
  const router = express.Router();

  router.post('/', requireAuth, async (req, res, next) => {
    try {
      const payload = validateConversationCreate(req.body || {});
      const conversation = await firestoreService.createConversation(req.user.uid, payload);
      res.status(201).json({ ok: true, conversation });
    } catch (error) {
      next(error);
    }
  });

  router.get('/', requireAuth, async (req, res, next) => {
    try {
      const conversations = await firestoreService.listConversations(req.user.uid);
      res.json({ ok: true, conversations });
    } catch (error) {
      next(error);
    }
  });

  router.get('/:conversationId/messages', requireAuth, async (req, res, next) => {
    try {
      const conversationId = validateSafeId(req.params.conversationId, 'conversationId');
      const messages = await firestoreService.getConversationMessages(req.user.uid, conversationId);
      res.json({ ok: true, messages });
    } catch (error) {
      next(error);
    }
  });

  router.post('/:conversationId/messages', requireAuth, async (req, res, next) => {
    try {
      const conversationId = validateSafeId(req.params.conversationId, 'conversationId');
      const payload = validateMessageCreate(req.body);
      const saved = await firestoreService.saveConversationMessage(
        req.user.uid,
        conversationId,
        payload,
      );
      res.status(201).json({ ok: true, ...saved });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/:conversationId', requireAuth, async (req, res, next) => {
    try {
      const conversationId = validateSafeId(req.params.conversationId, 'conversationId');
      const result = await firestoreService.deleteConversation(req.user.uid, conversationId);
      res.json({ ok: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

module.exports = { createConversationRoutes };
