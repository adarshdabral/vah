import { Router, type Request, type Response } from 'express';
import { requestAiJson } from '../clients/ai-engine.js';
import type { Config } from '../config.js';
import { success } from '../responses.js';

export function createMemoryRouter(config: Config) {
  const router = Router();

  router.get('/', async (req: Request, res: Response) => {
    const params = new URLSearchParams();
    for (const key of ['status', 'category']) {
      const value = req.query[key];
      if (typeof value === 'string' && value) params.set(key, value);
    }
    const suffix = params.size > 0 ? `?${params.toString()}` : '';
    const data = await requestAiJson<unknown>(config, req.requestId, `/ai/memory${suffix}`);
    res.json(success(req.requestId, data));
  });

  router.get('/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const data = await requestAiJson<unknown>(config, req.requestId, `/ai/memory/${encodeURIComponent(id)}`);
    res.json(success(req.requestId, data));
  });

  router.patch('/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const data = await requestAiJson<unknown>(config, req.requestId, `/ai/memory/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(req.body ?? {})
    });
    res.json(success(req.requestId, data));
  });

  router.delete('/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const data = await requestAiJson<unknown>(config, req.requestId, `/ai/memory/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    });
    res.json(success(req.requestId, data));
  });

  return router;
}
