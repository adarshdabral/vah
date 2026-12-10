import { Router, type Request, type Response } from 'express';
import { requestAiJson } from '../clients/ai-engine.js';
import type { Config } from '../config.js';
import { success } from '../responses.js';

type DocumentList = { documents: unknown[] };

export function createDocumentsRouter(config: Config) {
  const router = Router();

  router.get('/', async (req: Request, res: Response) => {
    const data = await requestAiJson<DocumentList>(config, req.requestId, '/ai/documents');
    res.json(success(req.requestId, data));
  });

  router.get('/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const data = await requestAiJson<unknown>(config, req.requestId, `/ai/documents/${encodeURIComponent(id)}`);
    res.json(success(req.requestId, data));
  });

  router.post('/sync', async (req: Request, res: Response) => {
    const data = await requestAiJson<unknown>(config, req.requestId, '/ai/documents/sync', {
      method: 'POST',
      body: JSON.stringify(req.body ?? {})
    });
    res.json(success(req.requestId, data));
  });

  router.post('/upload', async (req: Request, res: Response) => {
    const data = await requestAiJson<unknown>(config, req.requestId, '/ai/documents/upload', {
      method: 'POST',
      body: JSON.stringify(req.body ?? {})
    });
    res.status(201).json(success(req.requestId, data));
  });

  router.delete('/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const data = await requestAiJson<unknown>(config, req.requestId, `/ai/documents/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    });
    res.json(success(req.requestId, data));
  });

  return router;
}
