import { Router, type Request, type Response } from 'express';
import { requestAiJson } from '../clients/ai-engine.js';
import type { Config } from '../config.js';
import { success } from '../responses.js';

/**
 * Proxies deterministic, read-only business analytics. The AI Engine validates
 * every column, aggregation and row limit; the backend forwards the body as-is.
 */
export function createInsightsRouter(config: Config) {
  const router = Router();

  router.get('/', async (req: Request, res: Response) => {
    const data = await requestAiJson<unknown>(config, req.requestId, '/ai/insights');
    res.json(success(req.requestId, data));
  });

  router.post('/query', async (req: Request, res: Response) => {
    const data = await requestAiJson<unknown>(config, req.requestId, '/ai/insights/query', {
      method: 'POST',
      body: JSON.stringify(req.body)
    });
    res.json(success(req.requestId, data));
  });

  return router;
}
