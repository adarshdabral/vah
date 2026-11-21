import { Router } from 'express';
import { success } from '../responses.js';

export function createHealthRouter(checkAiEngine: () => Promise<boolean>) {
  const router = Router();
  const startedAt = Date.now();

  router.get('/', async (req, res) => {
    let aiEngine: 'ok' | 'unavailable' = 'unavailable';
    try {
      aiEngine = await checkAiEngine() ? 'ok' : 'unavailable';
    } catch {
      aiEngine = 'unavailable';
    }

    res.json(success(req.requestId, {
      status: 'ok',
      service: 'backend',
      uptimeSeconds: Math.round((Date.now() - startedAt) / 100) / 10,
      aiEngine
    }));
  });

  return router;
}
