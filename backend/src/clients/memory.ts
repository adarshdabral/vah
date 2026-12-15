import { randomUUID } from 'node:crypto';
import type { Config } from '../config.js';
import { requestAiJson } from './ai-engine.js';

export type MemoryMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
};

/**
 * Fire-and-forget memory extraction. Memory analysis must never delay or fail a
 * chat response, so errors are intentionally swallowed after logging.
 */
export function triggerMemoryAnalysis(
  config: Config,
  conversationId: string,
  assistantMessageId: string,
  messages: MemoryMessage[]
): void {
  if (!config.MEMORY_EXTRACTION_ENABLED) return;

  setImmediate(() => {
    void requestAiJson(config, randomUUID(), '/ai/memory/analyze', {
      method: 'POST',
      body: JSON.stringify({ conversationId, assistantMessageId, messages })
    }).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`${JSON.stringify({
        ts: new Date().toISOString(),
        level: 'warn',
        service: 'backend',
        event: 'memory_extraction_failed',
        conversationId,
        error: message
      })}\n`);
    });
  });
}
