import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { ChatResult, EmitEvent } from '../src/types.js';
import { makeConfig, makeRuntime } from './helpers.js';

function ndjson(text: string): Array<Record<string, unknown>> {
  return text.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe('AI Engine NDJSON chat stream', () => {
  it('streams ordered events and a complete payload', async () => {
    const config = makeConfig();
    const runtime = makeRuntime(config);
    const final: ChatResult = {
      answer: 'Grounded answer [S1].',
      intent: 'QUESTION_ANSWERING',
      abstained: false,
      sources: [{
        documentId: 'doc-1',
        documentName: 'policy.txt',
        pageNumber: null,
        chunkId: 'doc-1:0',
        excerpt: 'Grounded evidence.',
        score: 0.9
      }],
      validation: { evidenceSufficient: true, grounded: true, conflictDetected: false }
    };

    runtime.orchestrator = {
      async run({ requestId, emit }: { requestId: string; emit: EmitEvent }): Promise<ChatResult> {
        emit({ type: 'start', requestId });
        emit({ type: 'status', stage: 'retrieval', message: 'searching' });
        emit({ type: 'token', content: 'Grounded ' });
        emit({ type: 'token', content: 'answer [S1].' });
        emit({ type: 'sources', sources: final.sources });
        return final;
      }
    };

    const app = createApp({ config, runtime, checkOllama: async () => true });
    const response = await request(app)
      .post('/ai/chat')
      .set('Authorization', `Bearer ${config.AI_ENGINE_TOKEN}`)
      .send({ message: 'What is covered?', requestId: 'stream-1' });

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/application\/x-ndjson/);
    const events = ndjson(response.text);
    expect(events.map((event) => event.type)).toEqual([
      'start', 'status', 'token', 'token', 'sources', 'complete'
    ]);
    expect(events[0].requestId).toBe('stream-1');
    expect((events[5].data as ChatResult).answer).toBe(final.answer);
  });

  it('validates chat request bodies', async () => {
    const config = makeConfig();
    const app = createApp({ config, runtime: makeRuntime(config), checkOllama: async () => true });
    const response = await request(app)
      .post('/ai/chat')
      .set('Authorization', `Bearer ${config.AI_ENGINE_TOKEN}`)
      .send({ message: '' });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('emits an error event when the orchestrator fails mid-stream', async () => {
    const config = makeConfig();
    const runtime = makeRuntime(config);
    runtime.orchestrator = {
      async run({ requestId, emit }: { requestId: string; emit: EmitEvent }) {
        emit({ type: 'start', requestId });
        throw new Error('model unavailable');
      }
    };
    const app = createApp({ config, runtime, checkOllama: async () => true });
    const response = await request(app)
      .post('/ai/chat')
      .set('Authorization', `Bearer ${config.AI_ENGINE_TOKEN}`)
      .send({ message: 'hello' });

    expect(response.status).toBe(200);
    const events = ndjson(response.text);
    expect(events.at(-1)).toMatchObject({ type: 'error' });
    expect((events.at(-1)?.error as { code: string }).code).toBe('STREAM_ERROR');
  });
});
