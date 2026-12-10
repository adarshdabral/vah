import { Router, type Request, type Response } from 'express';
import { requestAiJson } from '../clients/ai-engine.js';
import type { Config } from '../config.js';
import { success } from '../responses.js';

export function createSettingsRouter(config: Config) {
  const router = Router();

  router.get('/', async (req: Request, res: Response) => {
    const data = await requestAiJson<unknown>(config, req.requestId, '/ai/settings');
    res.json(success(req.requestId, data));
  });

  router.put('/', async (req: Request, res: Response) => {
    const data = await requestAiJson<unknown>(config, req.requestId, '/ai/settings', {
      method: 'PUT',
      body: JSON.stringify(req.body ?? {})
    });
    res.json(success(req.requestId, data));
  });

  router.post('/reset', async (req: Request, res: Response) => {
    const data = await requestAiJson<unknown>(config, req.requestId, '/ai/settings/reset', {
      method: 'POST',
      body: JSON.stringify({})
    });
    res.json(success(req.requestId, data));
  });

  return router;
}
