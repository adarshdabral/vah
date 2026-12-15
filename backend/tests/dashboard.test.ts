import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { makeConfig, makeStore, okResponse } from './helpers.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('backend dashboard proxy', () => {
  it('merges AI Engine knowledge state with real conversation counts', async () => {
    const config = makeConfig();
    const store = makeStore();
    const app = createApp({ config, store, checkAiEngine: async () => true });

    const session = store.ensureSession();
    store.appendMessage(session.id, 'user', 'What are our top products?');
    store.appendMessage(session.id, 'assistant', 'Your top product is the trail jacket.');

    vi.stubGlobal('fetch', vi.fn(async () =>
      okResponse({
        profile: { configured: true, completeness: 30 },
        documents: { total: 2, indexed: 2, chunks: 5 },
        memories: { total: 1 },
        strategies: { total: 0 }
      })
    ));

    const response = await request(app).get('/api/dashboard');
    expect(response.status).toBe(200);
    expect(response.body.data.knowledge).toMatchObject({
      profile: { configured: true },
      documents: { total: 2 }
    });
    expect(response.body.data.conversations).toMatchObject({ conversations: 1, messages: 2 });
    expect(typeof response.body.data.conversations.latestConversationAt).toBe('string');
  });

  it('propagates AI Engine failures as upstream errors without fabricating state', async () => {
    const config = makeConfig();
    const store = makeStore();
    const app = createApp({ config, store, checkAiEngine: async () => true });

    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false,
      status: 500,
      json: async () => ({ error: { code: 'INTERNAL_ERROR', message: 'boom' } })
    })));

    const response = await request(app).get('/api/dashboard');
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_ERROR');
  });
});
