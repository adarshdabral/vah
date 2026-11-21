import { Router, type Request, type Response } from 'express';
import { AppError } from '../errors.js';
import { deleteDocument, syncDocuments } from '../ingestion/pipeline.js';
import type { Runtime } from '../runtime.js';
import { success } from '../responses.js';

export function createDocumentsRouter(runtime: Runtime) {
  const router = Router();

  router.get('/', (_req: Request, res: Response) => {
    res.json(success(_req.requestId, { documents: runtime.store.listDocuments() }));
  });

  router.post('/sync', async (req: Request, res: Response) => {
    const ids = Array.isArray(req.body?.documentIds)
      ? req.body.documentIds.filter((value: unknown): value is string => typeof value === 'string')
      : undefined;
    const summary = await syncDocuments(
      runtime.config,
      runtime.store,
      runtime.embedder,
      runtime.vectorStore,
      ids
    );
    res.json(success(req.requestId, summary));
  });

  router.get('/:id', (req: Request, res: Response) => {
    const document = runtime.store.getDocument(String(req.params.id));
    if (!document) throw new AppError(404, 'NOT_FOUND', 'Document not found');
    res.json(success(req.requestId, {
      document,
      chunks: runtime.store.getChunks(document.id).length
    }));
  });

  router.delete('/:id', async (req: Request, res: Response) => {
    const document = runtime.store.getDocument(String(req.params.id));
    if (!document) throw new AppError(404, 'NOT_FOUND', 'Document not found');
    const result = await deleteDocument(document.id, runtime.store, runtime.vectorStore);
    res.json(success(req.requestId, result));
  });

  return router;
}
