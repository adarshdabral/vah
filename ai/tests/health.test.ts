import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { makeConfig, makeRuntime } from './helpers.js';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('AI Engine health API', () => {
  it('reports configuration state without claiming an unverified Pinecone connection', async () => {
    const config = makeConfig({ PINECONE_API_KEY: '' });
    const app = createApp({ config, runtime: makeRuntime(config), checkOllama: async () => true });
    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(response.body.requestId).toBe(response.headers['x-request-id']);
    expect(response.body.data).toMatchObject({
      status: 'ok',
      service: 'ai-engine',
      ollama: 'ok',
      pinecone: 'not_configured',
      generationModel: 'qwen3.5:4b',
      embeddingModel: 'nomic-embed-text',
      embeddingDimension: null
    });
  });

  it('reports Ollama as unavailable when the check fails', async () => {
    const app = createApp({ config: makeConfig(), runtime: makeRuntime(), checkOllama: async () => false });
    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(response.body.data.ollama).toBe('unavailable');
  });

  it('reports indexed document count', async () => {
    const runtime = makeRuntime();
    const app = createApp({ config: makeConfig(), runtime, checkOllama: async () => true });
    const response = await request(app).get('/health');

    expect(response.body.data.indexedDocuments).toBe(0);
    runtime.store.close();
  });

  it('rejects invalid chunking configuration', () => {
    vi.stubEnv('AI_ENGINE_TOKEN', 'test-token');
    vi.stubEnv('PINECONE_API_KEY', 'test-key');
    vi.stubEnv('CHUNK_SIZE', '100');
    vi.stubEnv('CHUNK_OVERLAP', '100');

    expect(() => loadConfig()).toThrow();
  });
});
