import { Router, type Request, type Response } from 'express';
import { requestAiJson } from '../clients/ai-engine.js';
import type { Config } from '../config.js';
import { success } from '../responses.js';

/**
 * Proxies the AI Engine's categorised analytics. Pinecone index stats and all
 * category counts originate in the AI Engine; the backend adds nothing synthetic.
 */
export function createAnalyticsRouter(config: Config) {
  const router = Router();

  router.get('/', async (req: Request, res: Response) => {
    const data = await requestAiJson<unknown>(config, req.requestId, '/ai/analytics');
    res.json(success(req.requestId, data));
  });

  return router;
}
