import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { makeConfig, makeStore, okResponse } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());

describe('dataset lifecycle orchestration', () => {
  it('rolls back analytics activation when AI activation hook fails', async () => {
    const config = makeConfig();
    const store = makeStore();
    store.ensureSession('old', 'ds_old');
    store.appendMessage('old', 'user', 'hi');
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      calls.push(`${init.method ?? 'GET'} ${url}`);
      if (url.includes('/analytics/datasets/upload')) {
        return okResponse({ datasetId: 'ds_new', activated: true, activation: { previousDatasetId: 'ds_old' } });
      }
      if (url.includes('/ai/datasets/activate')) {
        return { ok: false, status: 502, json: async () => ({ error: { code: 'UPSTREAM_ERROR', message: 'pinecone down' } }), text: async () => '' } as Response;
      }
      if (url.includes('/rollback-activation')) {
        return okResponse({ status: 'rolled_back' });
      }
      return okResponse({});
    }));
    const app = createApp({ config, store, checkAiEngine: async () => true });
    const res = await request(app)
      .post('/api/datasets/upload')
      .attach('file', Buffer.from('a,b\n1,2'), { filename: 'x.csv', contentType: 'text/csv' })
      .field('activate', 'true');
    expect(res.status).toBe(502);
    expect(calls.some(c => c.includes('/rollback-activation'))).toBe(true);
    // conversations should NOT be cleared because activation failed
    expect(store.listSessions().length).toBe(1);
    store.close();
  });

  it('returns STALE_DATASET for conversation tied to previous dataset', async () => {
    const config = makeConfig();
    const store = makeStore();
    store.ensureSession('sess1', 'ds_old');
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/analytics/datasets/active')) return okResponse({ dataset: { id: 'ds_new' } });
      if (url.includes('/analytics/chat/context')) return okResponse({ kpis: { totalRevenue: 1 } });
      return okResponse({});
    }));
    const app = createApp({ config, store, checkAiEngine: async () => true });
    const res = await request(app).post('/api/chat').send({ message: 'What is revenue?', conversationId: 'sess1' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('STALE_DATASET');
    store.close();
  });
});
