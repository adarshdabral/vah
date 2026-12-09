import { Router, type Request, type Response } from 'express';
import type { Runtime } from '../runtime.js';
import { success } from '../responses.js';
import { AppError } from '../errors.js';

export function createDatasetsRouter(runtime: Runtime) {
  const router = Router();
  router.post('/activate', async (req: Request, res: Response) => {
    const { datasetId, previousDatasetId } = (req.body ?? {}) as { datasetId?: string; previousDatasetId?: string | null };
    if (previousDatasetId) {
      try {
        await runtime.vectorStore.deleteByFilter({ datasetId: { $eq: previousDatasetId } });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new AppError(502, 'UPSTREAM_ERROR', `Failed to clear previous dataset vectors: ${message}`);
      }
    }
    res.json(success(req.requestId, { datasetId: datasetId ?? null, previousDatasetId: previousDatasetId ?? null, status: 'ok' }));
  });
  return router;
}
