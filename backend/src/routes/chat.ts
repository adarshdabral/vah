import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requestAnalyticsJson } from '../clients/analytics-engine.js';
import { streamChat } from '../clients/ai-engine.js';
import type { Config } from '../config.js';
import { AppError } from '../errors.js';
import type { ConversationStore } from '../storage/conversations.js';

const historySchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1).max(20000)
});

const chatSchema = z.object({
  message: z.string().trim().min(1).max(8000),
  conversationId: z.preprocess(
    (v) => (v === null || v === '' ? undefined : v),
    z.string().regex(/^[A-Za-z0-9._-]{1,128}$/).optional()
  ),
  history: z.array(historySchema).max(40).optional()
});

type CompletionData = { answer?: string; sources?: unknown[] };

export function createChatRouter(config: Config, store: ConversationStore) {
  const router = Router();

  router.post('/', async (req: Request, res: Response) => {
    const parsed = chatSchema.safeParse(req.body);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
        code: issue.code
      }));
      throw new AppError(400, 'VALIDATION_ERROR', `Invalid chat request: ${issues.map(i => i.path || i.message).join(', ')}`, issues);
    }

    let datasetContext: unknown = null;
    let activeDatasetId: string | null = null;
    try {
      const active = await requestAnalyticsJson<any>(config, req.requestId, '/analytics/datasets/active');
      activeDatasetId = active?.dataset?.id ?? null;
      if (activeDatasetId) {
        const historyForQuery = (parsed.data.history ?? (parsed.data.conversationId ? store.getMessages(parsed.data.conversationId) : []))
          .map((m: any) => ({ role: m.role, content: m.content }));
        const [ctx, analyticsResult] = await Promise.all([
          requestAnalyticsJson<any>(config, req.requestId, `/analytics/chat/context?dataset_id=${encodeURIComponent(activeDatasetId)}&q=${encodeURIComponent(parsed.data.message)}`).catch(() => null),
          requestAnalyticsJson<any>(config, req.requestId, '/analytics/chat/query', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ question: parsed.data.message, dataset_id: activeDatasetId, history: historyForQuery })
          }).catch(() => null)
        ]);
        datasetContext = { ...(ctx && typeof ctx === 'object' ? ctx : {}), analyticsResult, activeDatasetId };
      }
    } catch {
      datasetContext = null;
    }

    const existing = parsed.data.conversationId ? store.getSession(parsed.data.conversationId) : undefined;
    if (existing && activeDatasetId && existing.datasetId !== activeDatasetId) {
      throw new AppError(409, 'STALE_DATASET', 'This conversation belongs to a previous dataset. Start a new chat for the active dataset.', {
        activeDatasetId,
        conversationDatasetId: existing.datasetId
      });
    }

    const session = store.ensureSession(parsed.data.conversationId, activeDatasetId);
    const history = store.getMessages(session.id).map((message) => ({
      role: message.role,
      content: message.content
    }));
    store.appendMessage(session.id, 'user', parsed.data.message);

    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Conversation-ID', session.id);
    res.setHeader('X-Accel-Buffering', 'no');

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.AI_REQUEST_TIMEOUT_MS);
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.on('close', onClose);

    const result: { completion: CompletionData | null } = { completion: null };
    let validEvents = 0;
    let streamError = false;

    try {
      const upstream = await streamChat(config, req.requestId, {
        message: parsed.data.message,
        history: parsed.data.history ?? history,
        requestId: req.requestId,
        datasetContext
      }, controller.signal);

      if (!upstream.ok || !upstream.body) {
        const detail = await upstream.text().catch(() => 'AI Engine request failed');
        res.write(`${JSON.stringify({ type: 'error', error: { code: 'UPSTREAM_ERROR', message: detail } })}\n`);
        streamError = true;
      } else {
        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        const processLine = (line: string): void => {
          const trimmed = line.trim();
          if (!trimmed) return;

          let event: { type?: string; data?: CompletionData };
          try {
            event = JSON.parse(trimmed) as { type?: string; data?: CompletionData };
          } catch {
            streamError = true;
            if (!res.writableEnded && !res.destroyed) {
              res.write(`${JSON.stringify({
                type: 'error',
                error: { code: 'INVALID_NDJSON', message: 'AI Engine returned an invalid streaming event' }
              })}\n`);
            }
            return;
          }

          validEvents += 1;
          if (!res.writableEnded && !res.destroyed) res.write(`${trimmed}\n`);
          if (event.type === 'complete' && event.data) result.completion = event.data;
          if (event.type === 'error') streamError = true;
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const line of lines) processLine(line);
        }

        processLine(buffer);
      }

      if (!streamError && validEvents === 0) {
        res.write(`${JSON.stringify({ type: 'error', error: { code: 'UPSTREAM_ERROR', message: 'AI Engine returned no valid events' } })}\n`);
        streamError = true;
      }

      if (result.completion && typeof result.completion.answer === 'string') {
        store.appendMessage(session.id, 'assistant', result.completion.answer, result.completion.sources ?? []);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Chat request failed';
      if (!res.headersSent) throw error;
      if (!res.writableEnded) {
        res.write(`${JSON.stringify({ type: 'error', error: { code: controller.signal.aborted ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_ERROR', message } })}\n`);
      }
    } finally {
      clearTimeout(timeout);
      res.off('close', onClose);
      if (!res.writableEnded) res.end();
    }
  });

  return router;
}
