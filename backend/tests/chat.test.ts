import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { makeConfig, makeStore, ndjsonStream } from './helpers.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

function build() {
  const config = makeConfig();
  const store = makeStore();
  const app = createApp({ config, store, checkAiEngine: async () => true });
  return { app, config, store };
}

describe('backend chat streaming proxy', () => {
  it('forwards NDJSON, sends the internal token and persists both messages', async () => {
    const { app, config, store } = build();
    let captured: RequestInit | null = null;

    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      captured = init;
      return {
        ok: true,
        body: ndjsonStream([
          JSON.stringify({ type: 'start', requestId: 'r1' }),
          JSON.stringify({ type: 'token', content: 'Grounded ' }),
          JSON.stringify({ type: 'token', content: 'answer.' }),
          JSON.stringify({ type: 'sources', sources: [{ documentName: 'policy.txt' }] }),
          JSON.stringify({
            type: 'complete',
            data: {
              answer: 'Grounded answer.',
              intent: 'QUESTION_ANSWERING',
              abstained: false,
              sources: [{ documentName: 'policy.txt' }],
              validation: { evidenceSufficient: true, grounded: true, conflictDetected: false }
            }
          })
        ])
      } as Response;
    }));

    const response = await request(app)
      .post('/api/chat')
      .send({ message: 'What is covered?', conversationId: 'conv-1' });

    expect(response.status).toBe(200);
    expect(response.headers['x-conversation-id']).toBe('conv-1');
    expect(response.headers['content-type']).toMatch(/application\/x-ndjson/);
    const events = response.text.trim().split('\n').map((line) => JSON.parse(line) as { type: string });
    expect(events.map((event) => event.type)).toEqual(['start', 'token', 'token', 'sources', 'complete']);
    expect(captured).not.toBeNull();
    expect((captured as RequestInit).headers).toMatchObject({ Authorization: `Bearer ${config.AI_ENGINE_TOKEN}` });

    const messages = store.getMessages('conv-1');
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatchObject({ role: 'user', content: 'What is covered?' });
    expect(messages[1]).toMatchObject({ role: 'assistant', content: 'Grounded answer.' });
    expect(messages[1].sources).toHaveLength(1);
    store.close();
  });

  it('triggers asynchronous memory analysis after a completed answer', async () => {
    const config = makeConfig({ MEMORY_EXTRACTION_ENABLED: true });
    const store = makeStore();
    const app = createApp({ config, store, checkAiEngine: async () => true });
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];

    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      if (String(url).endsWith('/ai/memory/analyze')) {
        calls.push({ url: String(url), body: JSON.parse(String(init.body)) as Record<string, unknown> });
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: { run: { id: 'run-1' }, created: [] } })
        } as Response;
      }

      return {
        ok: true,
        body: ndjsonStream([
          JSON.stringify({
            type: 'complete',
            data: {
              answer: 'Returning customers drive most revenue.',
              intent: 'QUESTION_ANSWERING',
              abstained: false,
              sources: [{ documentName: 'sales.csv', sourceType: 'file' }],
              validation: { evidenceSufficient: true, grounded: true, conflictDetected: false }
            }
          })
        ])
      } as Response;
    }));

    const response = await request(app)
      .post('/api/chat')
      .send({ message: 'Which customers drive revenue?', conversationId: 'conv-memory' });
    expect(response.status).toBe(200);

    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const persisted = store.getMessages('conv-memory');
    const assistantMessage = persisted.find((message) => message.role === 'assistant');
    expect(assistantMessage).toBeDefined();

    const call = calls[0];
    expect(call.url).toMatch(/\/ai\/memory\/analyze$/);
    expect(call.body).toMatchObject({
      conversationId: 'conv-memory',
      assistantMessageId: assistantMessage?.id
    });
    expect(call.body.messages).toEqual(persisted.map((message) => ({
      id: message.id,
      role: message.role,
      content: message.content
    })));

    store.close();
  });

  it('does not trigger memory analysis when disabled', async () => {
    const { app, store } = build();
    const urls: string[] = [];

    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(String(url));
      return {
        ok: true,
        body: ndjsonStream([
          JSON.stringify({ type: 'complete', data: { answer: 'Answer.', sources: [] } })
        ])
      } as Response;
    }));

    await request(app).post('/api/chat').send({ message: 'hello there', conversationId: 'conv-off' });
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(urls.some((url) => url.endsWith('/ai/memory/analyze'))).toBe(false);
    store.close();
  });

  it('uses stored history when the client does not send history', async () => {
    const { app, store } = build();
    store.ensureSession('conv-2');
    store.appendMessage('conv-2', 'user', 'Earlier question');
    store.appendMessage('conv-2', 'assistant', 'Earlier answer');

    let sentBody: { history?: Array<{ content: string }> } | null = null;
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      sentBody = JSON.parse(String(init.body)) as { history?: Array<{ content: string }> };
      return { ok: true, body: ndjsonStream([JSON.stringify({ type: 'token', content: 'ok' })]) } as Response;
    }));

    await request(app).post('/api/chat').send({ message: 'And the second one?', conversationId: 'conv-2' });

    expect(sentBody).not.toBeNull();
    expect((sentBody as { history: Array<{ content: string }> }).history.map((item) => item.content)).toEqual([
      'Earlier question', 'Earlier answer'
    ]);
    store.close();
  });

  it('emits an error event for invalid upstream responses', async () => {
    const { app, store } = build();
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false,
      status: 502,
      text: async () => 'AI Engine unavailable'
    } as Response)));

    const response = await request(app).post('/api/chat').send({ message: 'hello' });
    const events = response.text.trim().split('\n').map((line) => JSON.parse(line) as { type: string });
    expect(events.at(-1)?.type).toBe('error');
    store.close();
  });

  it('emits an error event when no valid NDJSON is returned', async () => {
    const { app, store } = build();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, body: ndjsonStream(['not-json']) } as Response)));

    const response = await request(app).post('/api/chat').send({ message: 'hello' });
    const events = response.text.trim().split('\n').map((line) => JSON.parse(line) as { type: string });
    expect(events.at(-1)?.type).toBe('error');
    store.close();
  });

  it('validates incoming chat requests', async () => {
    const { app, store } = build();
    const response = await request(app).post('/api/chat').send({ message: '' });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    store.close();
  });
});
