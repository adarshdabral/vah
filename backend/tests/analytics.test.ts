import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { makeConfig, makeStore, okResponse } from './helpers.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('backend analytics proxy', () => {
  it('forwards the AI Engine categorised analytics payload', async () => {
    const config = makeConfig();
    const store = makeStore();
    const app = createApp({ config, store, checkAiEngine: async () => true });
    const urls: string[] = [];

    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(String(url));
      return okResponse({
        pinecone: { indexName: 'knowledge-ai', totalRecordCount: 12, dimension: 768, namespaces: [] },
        totals: { uploadedFiles: 2, indexedFiles: 2 },
        categories: { sourceType: [{ key: 'file', documents: 2, indexed: 2, chunks: 12 }] }
      });
    }));

    const response = await request(app).get('/api/analytics');
    expect(response.status).toBe(200);
    expect(urls.some((url) => url.endsWith('/ai/analytics'))).toBe(true);
    expect(response.body.data).toMatchObject({
      pinecone: { totalRecordCount: 12 },
      totals: { uploadedFiles: 2 },
      categories: { sourceType: [{ key: 'file', chunks: 12 }] }
    });

    store.close();
  });

  it('propagates AI Engine failures as upstream errors', async () => {
    const config = makeConfig();
    const store = makeStore();
    const app = createApp({ config, store, checkAiEngine: async () => true });

    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false,
      status: 502,
      json: async () => ({ error: { code: 'UPSTREAM_ERROR', message: 'vector store unavailable' } })
    })));

    const response = await request(app).get('/api/analytics');
    expect(response.status).toBe(502);
    expect(response.body.error.code).toBe('UPSTREAM_ERROR');

    store.close();
  });
});
