import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { makeConfig, makeStore, okResponse } from './helpers.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('backend document proxy', () => {
  it('proxies document listing and sync with the internal token', async () => {
    const config = makeConfig();
    const store = makeStore();
    const app = createApp({ config, store, checkAiEngine: async () => true });
    const calls: Array<{ url: string; headers: HeadersInit | undefined }> = [];

    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers });
      if (url.endsWith('/sync')) {
        return okResponse({ discovered: 1, added: 1, updated: 0, unchanged: 0, failed: 0, deleted: 0, documents: [] });
      }
      return okResponse({ documents: [{ id: 'doc-1', name: 'policy.txt', status: 'indexed' }] });
    }));

    const list = await request(app).get('/api/documents');
    expect(list.status).toBe(200);
    expect(list.body.data.documents[0].name).toBe('policy.txt');

    const sync = await request(app).post('/api/documents/sync').send({});
    expect(sync.status).toBe(200);
    expect(sync.body.data.added).toBe(1);

    expect(calls[0].url).toBe('http://127.0.0.1:5000/ai/documents');
    expect(calls[1].url).toBe('http://127.0.0.1:5000/ai/documents/sync');
    expect((calls[0].headers as Record<string, string>).Authorization).toBe(`Bearer ${config.AI_ENGINE_TOKEN}`);
    store.close();
  });

  it('surfaces upstream errors with a structured response', async () => {
    const config = makeConfig();
    const store = makeStore();
    const app = createApp({ config, store, checkAiEngine: async () => true });

    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false,
      status: 404,
      json: async () => ({ error: { code: 'NOT_FOUND', message: 'Document not found' } })
    } as Response)));

    const response = await request(app).get('/api/documents/missing');
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
    store.close();
  });
});
