import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { makeConfig, makeRuntime } from './helpers.js';

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'ka-docs-'));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

function buildApp() {
  const config = makeConfig({ DOCUMENTS_DIR: directory });
  const runtime = makeRuntime(config);
  const app = createApp({ config, runtime, checkOllama: async () => true });
  return { app, config, runtime };
}

function auth(config: { AI_ENGINE_TOKEN: string }) {
  return `Bearer ${config.AI_ENGINE_TOKEN}`;
}

describe('AI Engine document management API', () => {
  it('lists documents and returns a structured sync summary', async () => {
    const { app, config } = buildApp();
    const list = await request(app).get('/ai/documents').set('Authorization', auth(config));
    expect(list.status).toBe(200);
    expect(list.body.data.documents).toEqual([]);

    const sync = await request(app).post('/ai/documents/sync').set('Authorization', auth(config)).send({});
    expect(sync.status).toBe(200);
    expect(sync.body.data).toMatchObject({ discovered: 0, added: 0, failed: 0, deleted: 0 });
  });

  it('returns 404 for unknown documents', async () => {
    const { app, config } = buildApp();
    const response = await request(app).get('/ai/documents/missing').set('Authorization', auth(config));
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });

  it('returns 404 when deleting an unknown document', async () => {
    const { app, config } = buildApp();
    const response = await request(app).delete('/ai/documents/missing').set('Authorization', auth(config));
    expect(response.status).toBe(404);
  });

  it('uploads multiple files sequentially and indexes each one', async () => {
    const { app, config, runtime } = buildApp();
    const first = await request(app)
      .post('/ai/documents/upload')
      .set('Authorization', auth(config))
      .send({ fileName: 'policy.txt', contentBase64: Buffer.from('Return window is thirty days.').toString('base64') });
    expect(first.status).toBe(201);
    expect(first.body.data.document.status).toBe('indexed');

    const second = await request(app)
      .post('/ai/documents/upload')
      .set('Authorization', auth(config))
      .send({ fileName: 'shipping.csv', contentBase64: Buffer.from('Carrier,Days\nUPS,3\n').toString('base64') });
    expect(second.status).toBe(201);
    expect(second.body.data.document.status).toBe('indexed');

    const indexed = runtime.store.listFileDocuments().filter((doc) => doc.status === 'indexed');
    expect(indexed.map((doc) => doc.name).sort()).toEqual(['policy.txt', 'shipping.csv']);
  });

  it('detects duplicate content and supports explicit replacement', async () => {
    const { app, config, runtime } = buildApp();
    const content = Buffer.from('Warranty covers manufacturing defects for one year.').toString('base64');

    const original = await request(app)
      .post('/ai/documents/upload')
      .set('Authorization', auth(config))
      .send({ fileName: 'warranty.txt', contentBase64: content });
    expect(original.status).toBe(201);

    const duplicate = await request(app)
      .post('/ai/documents/upload')
      .set('Authorization', auth(config))
      .send({ fileName: 'warranty-copy.txt', contentBase64: content });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('CONFLICT');
    expect(duplicate.body.error.details.existingDocument.name).toBe('warranty.txt');

    const replaced = await request(app)
      .post('/ai/documents/upload')
      .set('Authorization', auth(config))
      .send({ fileName: 'warranty-copy.txt', contentBase64: content, replace: true });
    expect(replaced.status).toBe(201);
    expect(replaced.body.data.duplicateDetected).toBe(true);

    const indexed = runtime.store.listFileDocuments().filter((doc) => doc.status === 'indexed');
    expect(indexed.map((doc) => doc.name)).toEqual(['warranty-copy.txt']);
  });
});
