import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { Runtime } from '../runtime.js';
import { success } from '../responses.js';
import { DEFAULT_APP_SETTINGS, normalizeSettings } from '../storage/database.js';

const patchSchema = z.object({
  temperature: z.number().min(0).max(1).optional(),
  topP: z.number().min(0).max(1).optional(),
  numPredict: z.number().int().min(128).max(8192).optional(),
  retrievalTopK: z.number().int().min(1).max(20).optional(),
  similarityThreshold: z.number().min(0).max(1).optional(),
  strictGrounding: z.boolean().optional()
}).strict();

export function createSettingsRouter(runtime: Runtime) {
  const router = Router();

  router.get('/', (_req: Request, res: Response) => {
    res.json(success(_req.requestId, {
      settings: runtime.store.getSettings(),
      defaults: DEFAULT_APP_SETTINGS
    }));
  });

  router.put('/', (req: Request, res: Response) => {
    const parsed = patchSchema.parse(req.body ?? {});
    const settings = runtime.store.updateSettings(normalizeSettings({ ...runtime.store.getSettings(), ...parsed }));
    res.json(success(req.requestId, { settings, defaults: DEFAULT_APP_SETTINGS }));
  });

  router.post('/reset', (_req: Request, res: Response) => {
    const settings = runtime.store.updateSettings(DEFAULT_APP_SETTINGS);
    res.json(success(_req.requestId, { settings, defaults: DEFAULT_APP_SETTINGS }));
  });

  return router;
}
