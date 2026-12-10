import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { AppError } from '../errors.js';
import type { Runtime } from '../runtime.js';
import type { ChatEvent, EmitEvent } from '../types.js';

const historySchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1).max(20000)
});

const chatSchema = z.object({
  message: z.string().min(1).max(8000),
  history: z.array(historySchema).max(200).default([]),
  requestId: z.string().regex(/^[A-Za-z0-9._-]{1,128}$/).optional()
});

export function createChatRouter(runtime: Runtime) {
  const router = Router();

  router.post('/', async (req: Request, res: Response) => {
    const parsed = chatSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid chat request', parsed.error.issues);
    }

    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');

    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.on('close', onClose);

    const emit: EmitEvent = (event: ChatEvent) => {
      if (!res.writableEnded && !res.destroyed) {
        res.write(`${JSON.stringify(event)}\n`);
      }
    };

    try {
      const result = await runtime.orchestrator.run({
        message: parsed.data.message,
        history: parsed.data.history.slice(-40),
        requestId: parsed.data.requestId ?? req.requestId,
        emit,
        signal: controller.signal
      });
      emit({ type: 'complete', data: result });
    } catch (error) {
      if (!res.headersSent) throw error;
      const message = error instanceof Error ? error.message : 'Stream failed';
      emit({ type: 'error', error: { code: 'STREAM_ERROR', message } });
    } finally {
      res.off('close', onClose);
      if (!res.writableEnded) res.end();
    }
  });

  return router;
}
