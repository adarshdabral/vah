import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { streamChat } from '../clients/ai-engine.js';
import { triggerMemoryAnalysis } from '../clients/memory.js';
import type { Config } from '../config.js';
import { AppError } from '../errors.js';
import type { ConversationStore } from '../storage/conversations.js';

const historySchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1).max(20000)
});

const chatSchema = z.object({
  message: z.string().min(1).max(8000),
  conversationId: z.string().regex(/^[A-Za-z0-9._-]{1,128}$/).optional(),
  history: z.array(historySchema).max(200).optional()
});

type CompletionData = { answer?: string; sources?: unknown[] };

export function createChatRouter(config: Config, store: ConversationStore) {
  const router = Router();

  router.post('/', async (req: Request, res: Response) => {
    const parsed = chatSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid chat request', parsed.error.issues);
    }

    const session = store.ensureSession(parsed.data.conversationId);
    const history = (parsed.data.history ?? store.getMessages(session.id).map((message) => ({
      role: message.role,
      content: message.content
    }))).slice(-40);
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
        history,
        requestId: req.requestId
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
        const assistantMessage = store.appendMessage(
          session.id,
          'assistant',
          result.completion.answer,
          result.completion.sources ?? []
        );
        // Fire-and-forget: memory extraction is serialized in the AI Engine and
        // must never delay or fail this chat response.
        const memoryMessages = store.getMessages(session.id)
          .slice(-12)
          .map((message) => ({ id: message.id, role: message.role, content: message.content }));
        triggerMemoryAnalysis(config, session.id, assistantMessage.id, memoryMessages);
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
