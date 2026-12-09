import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { requestAnalyticsJson } from '../clients/analytics-engine.js';
import { requestAiJson } from '../clients/ai-engine.js';
import type { Config } from '../config.js';
import { AppError } from '../errors.js';
import { success } from '../responses.js';
import type { ConversationStore } from '../storage/conversations.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

export function createDatasetsRouter(config: Config, store?: ConversationStore) {
  const router = Router();

  router.get('/active', async (req: Request, res: Response) => {
    const data = await requestAnalyticsJson<any>(config, req.requestId, '/analytics/datasets/active');
    res.json(success(req.requestId, data));
  });

  router.get('/', async (req: Request, res: Response) => {
    const data = await requestAnalyticsJson<any>(config, req.requestId, '/analytics/datasets');
    res.json(success(req.requestId, data));
  });

  router.post('/upload', upload.single('file'), async (req: Request, res: Response) => {
    if (!req.file) throw new AppError(400, 'VALIDATION_ERROR', 'File is required');
    const form = new FormData();
    form.append('file', new Blob([req.file.buffer], { type: req.file.mimetype || 'application/octet-stream' }), req.file.originalname);
    const mapping = typeof req.body?.mapping === 'string' ? req.body.mapping : undefined;
    if (mapping) form.append('mapping', mapping);
    const activate = typeof req.body?.activate === 'string' ? req.body.activate : 'true';
    form.append('activate', activate);
    const data = await requestAnalyticsJson<any>(config, req.requestId, '/analytics/datasets/upload', { method: 'POST', body: form as any });
    if (data?.activated && data?.datasetId) {
      const previousDatasetId = data?.activation?.previousDatasetId ?? null;
      try {
        await requestAiJson<any>(config, req.requestId, '/ai/datasets/activate', {
          method: 'POST',
          body: JSON.stringify({ datasetId: data.datasetId, previousDatasetId })
        });
      } catch (error) {
        try { await requestAnalyticsJson<any>(config, req.requestId, `/analytics/datasets/${encodeURIComponent(data.datasetId)}/rollback-activation`, { method: 'POST' }); } catch {}
        throw error;
      }
      try {
        await requestAnalyticsJson<any>(config, req.requestId, `/analytics/datasets/${encodeURIComponent(data.datasetId)}/finalize-activation`, { method: 'POST' });
      } catch (error) {
        // Vector cleanup succeeded; DB cleanup failed. Do not auto-rollback active dataset, but report clearly.
        throw new AppError(502, 'UPSTREAM_ERROR', `Dataset activated but cleanup failed: ${error instanceof Error ? error.message : String(error)}`);
      }
      try { store?.invalidateForDatasetReplacement(data.datasetId); } catch {}
    }
    res.json(success(req.requestId, data));
  });

  router.post('/:id/activate', async (req: Request, res: Response) => {
    const id = encodeURIComponent(String(req.params.id));
    const activated = await requestAnalyticsJson<any>(config, req.requestId, `/analytics/datasets/${id}/activate`, { method: 'POST' });
    try {
      await requestAiJson<any>(config, req.requestId, '/ai/datasets/activate', {
        method: 'POST',
        body: JSON.stringify({ datasetId: activated?.datasetId, previousDatasetId: activated?.previousDatasetId ?? null })
      });
    } catch (error) {
      try { await requestAnalyticsJson<any>(config, req.requestId, `/analytics/datasets/${id}/rollback-activation`, { method: 'POST' }); } catch {}
      throw error;
    }
    try { await requestAnalyticsJson<any>(config, req.requestId, `/analytics/datasets/${id}/finalize-activation`, { method: 'POST' }); } catch {}
    try { store?.invalidateForDatasetReplacement(activated?.datasetId); } catch {}
    res.json(success(req.requestId, activated));
  });

  router.post('/preview', upload.single('file'), async (req: Request, res: Response) => {
    if (!req.file) throw new AppError(400, 'VALIDATION_ERROR', 'File is required');
    const form = new FormData();
    form.append('file', new Blob([req.file.buffer], { type: req.file.mimetype || 'application/octet-stream' }), req.file.originalname);
    if (typeof req.body?.mapping === 'string' && req.body.mapping) form.append('mapping', req.body.mapping);
    const data = await requestAnalyticsJson<any>(config, req.requestId, '/analytics/datasets/preview', { method: 'POST', body: form as any });
    res.json(success(req.requestId, data));
  });

  router.get('/dashboard', async (req: Request, res: Response) => {
    const qs = new URLSearchParams();
    for (const key of ['date_from', 'date_to', 'region', 'category', 'channel']) {
      const v = req.query[key];
      if (typeof v === 'string' && v) qs.set(key, v);
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const data = await requestAnalyticsJson<any>(config, req.requestId, `/analytics/dashboard${suffix}`);
    res.json(success(req.requestId, data));
  });

  router.get('/:id/dashboard', async (req: Request, res: Response) => {
    const qs = new URLSearchParams({ dataset_id: String(req.params.id) });
    for (const key of ['date_from', 'date_to', 'region', 'category', 'channel']) {
      const v = req.query[key];
      if (typeof v === 'string' && v) qs.set(key, v);
    }
    const data = await requestAnalyticsJson<any>(config, req.requestId, `/analytics/dashboard?${qs.toString()}`);
    res.json(success(req.requestId, data));
  });

  router.get('/forecast', async (req: Request, res: Response) => {
    const horizon = typeof req.query.horizon === 'string' ? req.query.horizon : '30';
    const data = await requestAnalyticsJson<any>(config, req.requestId, `/analytics/forecast?horizon=${encodeURIComponent(horizon)}`);
    res.json(success(req.requestId, data));
  });

  router.get('/:id/forecast', async (req: Request, res: Response) => {
    const horizon = typeof req.query.horizon === 'string' ? req.query.horizon : '30';
    const data = await requestAnalyticsJson<any>(config, req.requestId, `/analytics/forecast?dataset_id=${encodeURIComponent(String(req.params.id))}&horizon=${encodeURIComponent(horizon)}`);
    res.json(success(req.requestId, data));
  });

  router.get('/:id/chat-context', async (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const data = await requestAnalyticsJson<any>(config, req.requestId, `/analytics/chat/context?dataset_id=${encodeURIComponent(String(req.params.id))}&q=${encodeURIComponent(q)}`);
    res.json(success(req.requestId, data));
  });

  return router;
}
