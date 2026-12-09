import { Router } from 'express';
import type { Config } from '../config.js';
import { success } from '../responses.js';

async function checkAnalytics(config: Config): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    const res = await fetch(`${config.ANALYTICS_ENGINE_URL.replace(/\/+$/, '')}/health`, { signal: controller.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function createHealthRouter(checkAiEngine: () => Promise<boolean>, config?: Config) {
  const router = Router();
  const startedAt = Date.now();

  router.get('/', async (req, res) => {
    let aiEngine: 'ok' | 'unavailable' = 'unavailable';
    try {
      aiEngine = await checkAiEngine() ? 'ok' : 'unavailable';
    } catch {
      aiEngine = 'unavailable';
    }

    const analytics = config ? (await checkAnalytics(config) ? 'ok' : 'unavailable') : 'not_configured';
    res.json(success(req.requestId, {
      status: 'ok',
      service: 'backend',
      uptimeSeconds: Math.round((Date.now() - startedAt) / 100) / 10,
      aiEngine,
      analytics
    }));
  });

  return router;
}
