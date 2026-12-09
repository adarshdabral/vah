import type { Config } from '../src/config.js';
import { ConversationStore } from '../src/storage/conversations.js';

export function makeConfig(overrides: Partial<Config> = {}): Config {
  return {
    PORT: 4000,
    HOST: '127.0.0.1',
    FRONTEND_ORIGIN: 'http://127.0.0.1:5500',
    AI_ENGINE_URL: 'http://127.0.0.1:5000',
    AI_ENGINE_TOKEN: 'test-token',
    AI_REQUEST_TIMEOUT_MS: 30000,
    ANALYTICS_ENGINE_URL: 'http://127.0.0.1:8000',
    ANALYTICS_REQUEST_TIMEOUT_MS: 30000,
    STORAGE_DB_PATH: ':memory:',
    ...overrides
  };
}

export function makeStore(): ConversationStore {
  return new ConversationStore(':memory:');
}

export function ndjsonStream(lines: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(`${lines.join('\n')}\n`));
      controller.close();
    }
  });
}

export function okResponse(data: unknown, init: ResponseInit = {}): Response {
  return {
    ok: true,
    status: 200,
    json: async () => ({ requestId: 'upstream', data }),
    text: async () => JSON.stringify({ data }),
    ...init
  } as Response;
}
