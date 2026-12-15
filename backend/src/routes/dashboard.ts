import { Router, type Request, type Response } from 'express';
import { requestAiJson } from '../clients/ai-engine.js';
import type { Config } from '../config.js';
import { success } from '../responses.js';
import type { ConversationStore } from '../storage/conversations.js';

type AiDashboard = Record<string, unknown>;

/**
 * Combines AI Engine knowledge state with backend-owned conversation counts.
 * Both sources are real persisted data; this route performs no estimation.
 */
export function createDashboardRouter(config: Config, store: ConversationStore) {
  const router = Router();

  router.get('/', async (req: Request, res: Response) => {
    const knowledge = await requestAiJson<AiDashboard>(config, req.requestId, '/ai/dashboard');
    res.json(success(req.requestId, {
      knowledge,
      conversations: store.stats()
    }));
  });

  return router;
}
