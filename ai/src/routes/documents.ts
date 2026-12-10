import { mkdir, rm, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { AppError } from '../errors.js';
import { deleteDocument, syncDocuments } from '../ingestion/pipeline.js';
import { isSupportedFile } from '../parsing/index.js';
import type { Runtime } from '../runtime.js';
import { success } from '../responses.js';

const uploadSchema = z.object({
  fileName: z.string().min(1).max(255),
  contentBase64: z.string().min(1)
});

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

  router.post('/upload', async (req: Request, res: Response) => {
    const parsed = uploadSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid upload request', parsed.error.issues);
    }

    const safeName = basename(parsed.data.fileName).replace(/[^\w.\-() ]+/g, '_').trim();
    if (!safeName || !isSupportedFile(safeName)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Unsupported file type. Use PDF, MD, TXT, DOCX, or XLSX.');
    }

    const buffer = Buffer.from(parsed.data.contentBase64, 'base64');
    if (buffer.length === 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Uploaded file is empty');
    }
    if (buffer.length > 25 * 1024 * 1024) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Document too large (max 25MB)');
    }

    await mkdir(runtime.config.DOCUMENTS_DIR, { recursive: true });
    const targetPath = resolve(runtime.config.DOCUMENTS_DIR, safeName);
    const docsRoot = resolve(runtime.config.DOCUMENTS_DIR);
    if (!targetPath.startsWith(`${docsRoot}/`) && targetPath !== docsRoot) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid file path');
    }

    await writeFile(targetPath, buffer);
    const summary = await syncDocuments(runtime.config, runtime.store, runtime.embedder, runtime.vectorStore);
    const document = runtime.store.listDocuments().find((item) => item.name === safeName) ?? null;

    res.status(201).json(success(req.requestId, { document, summary }));
  });

  router.delete('/:id', async (req: Request, res: Response) => {
    const document = runtime.store.getDocument(String(req.params.id));
    if (!document) throw new AppError(404, 'NOT_FOUND', 'Document not found');

    const docsRoot = resolve(runtime.config.DOCUMENTS_DIR);
    const sourcePath = resolve(docsRoot, document.relativePath);
    if (sourcePath.startsWith(`${docsRoot}/`)) {
      await rm(sourcePath, { force: true });
    }

    const result = await deleteDocument(document.id, runtime.store, runtime.vectorStore);
    res.json(success(req.requestId, { ...result, fileRemoved: true }));
  });

  return router;
}
