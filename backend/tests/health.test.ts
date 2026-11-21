import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { makeConfig, makeStore } from './helpers.js';

function build(checkAiEngine: () => Promise<boolean>) {
  const config = makeConfig();
  const store = makeStore();
  return { app: createApp({ config, store, checkAiEngine }), config, store };
}

describe('backend health API', () => {
  it('reports backend status and AI Engine availability', async () => {
    const { app, store } = build(async () => true);
    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(response.headers['x-request-id']).toMatch(/^[A-Za-z0-9._-]{1,128}$/);
    expect(response.body.requestId).toBe(response.headers['x-request-id']);
    expect(response.body.data).toMatchObject({
      status: 'ok',
      service: 'backend',
      aiEngine: 'ok'
    });
    store.close();
  });

  it('reports AI Engine as unavailable when the check fails', async () => {
    const { app, store } = build(async () => false);
    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(response.body.data.aiEngine).toBe('unavailable');
    store.close();
  });

  it('returns a structured error for unknown routes', async () => {
    const { app, store } = build(async () => true);
    const response = await request(app).get('/does-not-exist');

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
    expect(response.body.requestId).toBeDefined();
    store.close();
  });

  it('answers CORS preflight for the configured frontend', async () => {
    const { app, store } = build(async () => true);
    const response = await request(app)
      .options('/api/chat')
      .set('Origin', 'http://127.0.0.1:5500')
      .set('Access-Control-Request-Method', 'POST');

    expect(response.status).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe('http://127.0.0.1:5500');
    expect(response.headers['access-control-allow-methods']).toContain('POST');
    store.close();
  });
});
