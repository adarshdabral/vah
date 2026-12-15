import { Router, type Request, type Response } from 'express';
import type { Runtime } from '../runtime.js';
import { success } from '../responses.js';

export function createHealthRouter(runtime: Runtime, checkOllama: () => Promise<boolean>) {
  const router = Router();
  const startedAt = Date.now();

  router.get('/', async (req: Request, res: Response) => {
    let ollama: 'ok' | 'unavailable' = 'unavailable';
    try {
      ollama = await checkOllama() ? 'ok' : 'unavailable';
    } catch {
      ollama = 'unavailable';
    }

    const configured = Boolean(runtime.config.PINECONE_API_KEY && runtime.config.PINECONE_INDEX_HOST);
    res.json(success(req.requestId, {
      status: 'ok',
      service: 'ai-engine',
      uptimeSeconds: Math.round((Date.now() - startedAt) / 100) / 10,
      ollama,
      pinecone: configured ? 'not_checked' : 'not_configured',
      generationModel: runtime.config.OLLAMA_CHAT_MODEL,
      embeddingModel: runtime.config.OLLAMA_EMBEDDING_MODEL,
      embeddingDimension: null,
      documentsDir: runtime.config.DOCUMENTS_DIR,
      indexedDocuments: runtime.store.listFileDocuments().filter((document) => document.status === 'indexed').length
    }));
  });

  return router;
}
