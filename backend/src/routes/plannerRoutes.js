const express = require('express');
const capabilityRegistry = require('../../../shared/capabilityRegistry.json');
const { redactSensitiveSecrets, validateActionRequest } = require('../../../shared/actions.cjs');
const { ApiError } = require('../middleware/validate');

function createPlannerRoutes({ requireAuth, config = {} }) {
  const router = express.Router();
  const getGeminiKey = () => (config.geminiApiKey || process.env.GEMINI_API_KEY || '').trim();

  router.get('/status', requireAuth, (_req, res) => {
    const aiConfigured = Boolean(getGeminiKey());
    res.json({
      ok: true,
      aiConfigured,
      provider: aiConfigured ? 'gemini_rest' : 'deterministic_goal_engine',
      capabilitiesCount: Object.keys(capabilityRegistry.capabilities || {}).length,
    });
  });

  router.post('/plan', requireAuth, async (req, res, next) => {
    try {
      const rawInstruction = typeof req.body?.instruction === 'string' ? req.body.instruction.trim() : '';
      if (!rawInstruction || rawInstruction.length > 4000) {
        throw new ApiError(400, 'INVALID_INSTRUCTION', 'instruction must be 1 to 4000 characters.');
      }
      const sanitizedInstruction = redactSensitiveSecrets(rawInstruction);
      const apiKey = getGeminiKey();
      if (!apiKey) {
        res.json({
          ok: true,
          aiUsed: false,
          fallbackMode: 'local_goal_engine',
          reason: 'GEMINI_API_KEY is not configured in backend/.env; using local goal understanding engine.',
        });
        return;
      }

      const systemPrompt = [
        'You are the ASTRIX task planner. Never propose raw shell, PowerShell, eval, or software installation.',
        'Return strict JSON with { "goalSummary": string, "steps": [ { "actionId": string, "label": string, "params": object } ] }.',
        `Allowed capabilities: ${JSON.stringify(Object.keys(capabilityRegistry.capabilities))}.`,
      ].join(' ');

      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
      const upstream = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [{ text: `${systemPrompt}\n\nInstruction: ${sanitizedInstruction}` }],
            },
          ],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
        }),
      });

      if (!upstream.ok) {
        res.json({
          ok: true,
          aiUsed: false,
          fallbackMode: 'local_goal_engine',
          reason: `Gemini planner returned HTTP ${upstream.status}; falling back to local goal engine.`,
        });
        return;
      }

      const payload = await upstream.json();
      const rawText = payload?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      let parsed = null;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }

      if (!parsed || !Array.isArray(parsed.steps)) {
        res.json({ ok: true, aiUsed: false, fallbackMode: 'local_goal_engine' });
        return;
      }

      // Every AI-proposed step MUST pass strict shared contract validation independently
      const validatedSteps = [];
      for (let i = 0; i < Math.min(parsed.steps.length, 15); i += 1) {
        const candidate = parsed.steps[i];
        const validation = validateActionRequest({
          requestId: `ai-step-${i + 1}`,
          actionId: candidate?.actionId,
          params: candidate?.params || {},
        });
        if (!validation.valid) {
          res.json({
            ok: true,
            aiUsed: false,
            fallbackMode: 'local_goal_engine',
            rejectedReason: validation.error,
          });
          return;
        }
        validatedSteps.push({
          stepId: `step-${i + 1}`,
          actionId: validation.request.actionId,
          label:
            typeof candidate?.label === 'string' && candidate.label.trim()
              ? redactSensitiveSecrets(candidate.label.trim().slice(0, 160))
              : validation.contract.label,
          params: validation.request.params,
          classification: validation.classification,
        });
      }

      res.json({
        ok: true,
        aiUsed: true,
        goalSummary:
          typeof parsed.goalSummary === 'string'
            ? redactSensitiveSecrets(parsed.goalSummary.trim().slice(0, 400))
            : sanitizedInstruction,
        steps: validatedSteps,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

module.exports = { createPlannerRoutes };
