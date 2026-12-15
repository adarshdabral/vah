import { Router, type Request, type Response } from 'express';
import { requestAiJson } from '../clients/ai-engine.js';
import type { Config } from '../config.js';
import { success } from '../responses.js';

export function createBusinessRouter(config: Config) {
  const router = Router();

  router.get('/profile', async (req: Request, res: Response) => {
    const data = await requestAiJson<unknown>(config, req.requestId, '/ai/business/profile');
    res.json(success(req.requestId, data));
  });

  router.put('/profile', async (req: Request, res: Response) => {
    const data = await requestAiJson<unknown>(config, req.requestId, '/ai/business/profile', {
      method: 'PUT',
      body: JSON.stringify(req.body ?? {})
    });
    res.json(success(req.requestId, data));
  });

  router.delete('/profile', async (req: Request, res: Response) => {
    const data = await requestAiJson<unknown>(config, req.requestId, '/ai/business/profile', {
      method: 'DELETE'
    });
    res.json(success(req.requestId, data));
  });

  return router;
}
