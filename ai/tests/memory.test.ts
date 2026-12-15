import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { extractMemoryCandidates, normalizeStatement } from '../src/memory/extractor.js';
import {
  analyzeConversation,
  memoryDocumentId,
  statementSimilarity
} from '../src/memory/service.js';
import { DocumentStore } from '../src/storage/database.js';
import { fakeEmbedder, fakeVectorStore, makeConfig, makeRuntime } from './helpers.js';

type LlmMemory = Record<string, unknown>;

function llmReturning(memories: LlmMemory[]): typeof fetch {
  return (async () => ({
    ok: true,
    json: async () => ({ message: { content: JSON.stringify({ memories }) } })
  })) as unknown as typeof fetch;
}

function input(assistantMessageId: string) {
  return {
    conversationId: 'conv-1',
    assistantMessageId,
    messages: [
      { id: 'u1', role: 'user' as const, content: 'The main sales channel is the online store.' },
      { id: 'a1', role: 'assistant' as const, content: 'You should consider expanding to marketplaces.' },
      { id: 'u2', role: 'user' as const, content: 'Our biggest challenge is stockouts during the holiday season.' }
    ]
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('memory extraction', () => {
  it('keeps user-supported memories and rejects assistant speculation', async () => {
    const config = makeConfig();
    const candidates = await extractMemoryCandidates(config, input('a1'), llmReturning([
      {
        category: 'challenge',
        statement: 'Stockouts during the holiday season are a major challenge.',
        confidence: 0.9,
        evidenceQuote: 'Our biggest challenge is stockouts during the holiday season.',
        evidenceMessageId: 'u2'
      },
      {
        category: 'decision',
        statement: 'The business should expand to marketplaces.',
        confidence: 0.95,
        evidenceQuote: 'You should consider expanding to marketplaces.',
        evidenceMessageId: 'a1'
      }
    ]));

    expect(candidates).toHaveLength(1);
    expect(candidates[0].category).toBe('challenge');
    expect(candidates[0].evidence[0].messageId).toBe('u2');
  });

  it('normalizes statements and measures similarity', () => {
    expect(normalizeStatement('  The MAIN   sales channel! ')).toBe('the main sales channel');
    expect(statementSimilarity(
      'The main sales channel is the online store',
      'The main sales channel is retail partners'
    )).toBeGreaterThanOrEqual(0.5);
  });
});

describe('memory lifecycle', () => {
  function setup() {
    const config = makeConfig();
    const store = new DocumentStore(':memory:');
    return {
      config,
      store,
      embedder: fakeEmbedder(),
      vectorStore: fakeVectorStore(),
      fetch: llmReturning([{
        category: 'decision',
        statement: 'The main sales channel is the online store.',
        confidence: 0.9,
        evidenceQuote: 'The main sales channel is the online store.',
        evidenceMessageId: 'u1'
      }])
    };
  }

  it('activates confident, non-conflicting memories and indexes them', async () => {
    const { config, store, embedder, vectorStore, fetch } = setup();
    try {
      const result = await analyzeConversation(input('a1'), config, store, embedder, vectorStore, fetch);
      expect(result.run.status).toBe('completed');
      expect(result.created).toHaveLength(1);
      const memory = result.created[0];
      expect(memory.status).toBe('active');
      expect(memory.evidence).toHaveLength(1);

      const document = store.getDocument(memoryDocumentId(memory.id));
      expect(document?.sourceType).toBe('business_memory');
      expect(document?.status).toBe('indexed');
      expect(store.getChunks(memoryDocumentId(memory.id)).length).toBeGreaterThan(0);
    } finally {
      store.close();
    }
  });

  it('deduplicates repeated statements without creating extra memories', async () => {
    const { config, store, embedder, vectorStore, fetch } = setup();
    try {
      const first = await analyzeConversation(input('a1'), config, store, embedder, vectorStore, fetch);
      const second = await analyzeConversation(input('a2'), config, store, embedder, vectorStore, fetch);
      expect(first.created).toHaveLength(1);
      expect(second.created).toHaveLength(0);
      expect(store.listMemories({ status: 'active' })).toHaveLength(1);
      expect(first.created[0].id).toBe(store.listMemories({ status: 'active' })[0].id);
    } finally {
      store.close();
    }
  });

  it('preserves contradictions as conflict memories without replacing the active one', async () => {
    const { config, store, embedder, vectorStore } = setup();
    try {
      await analyzeConversation(input('a1'), config, store, embedder, vectorStore, llmReturning([{
        category: 'business_fact',
        statement: 'The main sales channel is the online store',
        confidence: 0.9,
        evidenceQuote: 'The main sales channel is the online store.',
        evidenceMessageId: 'u1'
      }]));

      const result = await analyzeConversation(input('a2'), config, store, embedder, vectorStore, llmReturning([{
        category: 'business_fact',
        statement: 'The main sales channel is retail partners',
        confidence: 0.9,
        evidenceQuote: 'The main sales channel is the online store.',
        evidenceMessageId: 'u1'
      }]));

      expect(result.created[0].status).toBe('conflict');
      expect(store.listMemories({ status: 'active' })).toHaveLength(1);
      expect(store.listMemories({ status: 'conflict' })).toHaveLength(1);
      expect(store.getDocument(memoryDocumentId(result.created[0].id))).toBeNull();
    } finally {
      store.close();
    }
  });

  it('lets explicit corrections supersede and de-index earlier memories', async () => {
    const { config, store, embedder, vectorStore } = setup();
    try {
      const first = await analyzeConversation(input('a1'), config, store, embedder, vectorStore, llmReturning([{
        category: 'business_fact',
        statement: 'The average order value is 45 dollars',
        confidence: 0.9,
        evidenceQuote: 'The main sales channel is the online store.',
        evidenceMessageId: 'u1'
      }]));

      const corrected = await analyzeConversation(input('a2'), config, store, embedder, vectorStore, llmReturning([{
        category: 'correction',
        statement: 'The average order value is 60 dollars',
        confidence: 0.9,
        evidenceQuote: 'The main sales channel is the online store.',
        evidenceMessageId: 'u1',
        isCorrection: true,
        supersedesStatement: 'The average order value is 45 dollars'
      }]));

      expect(corrected.created[0].status).toBe('active');
      expect(corrected.created[0].supersedesId).toBe(first.created[0].id);
      expect(store.getMemory(first.created[0].id)?.status).toBe('superseded');
      expect(store.getDocument(memoryDocumentId(first.created[0].id))?.status).toBe('deleted');
      expect(store.getDocument(memoryDocumentId(corrected.created[0].id))?.status).toBe('indexed');
    } finally {
      store.close();
    }
  });
});

describe('memory admin API', () => {
  function buildApp() {
    const config = makeConfig();
    const runtime = makeRuntime(config);
    const app = createApp({ config, runtime, checkOllama: async () => true });
    return { app, config, runtime };
  }

  function auth(config: { AI_ENGINE_TOKEN: string }) {
    return `Bearer ${config.AI_ENGINE_TOKEN}`;
  }

  it('lists, approves, edits and deletes memories', async () => {
    const { app, config, runtime } = buildApp();
    vi.stubGlobal('fetch', llmReturning([{
      category: 'goal',
      statement: 'Increase repeat purchases by 15 percent.',
      confidence: 0.6,
      evidenceQuote: 'The main sales channel is the online store.',
      evidenceMessageId: 'u1'
    }]));

    const analyzed = await request(app)
      .post('/ai/memory/analyze')
      .set('Authorization', auth(config))
      .send(input('a1'));
    expect(analyzed.status).toBe(200);
    const memory = analyzed.body.data.created[0];
    expect(memory.status).toBe('candidate');
    expect(runtime.store.getDocument(memoryDocumentId(memory.id))).toBeNull();

    const approved = await request(app)
      .patch(`/ai/memory/${memory.id}`)
      .set('Authorization', auth(config))
      .send({ status: 'active' });
    expect(approved.status).toBe(200);
    expect(approved.body.data.memory.status).toBe('active');
    expect(runtime.store.getDocument(memoryDocumentId(memory.id))?.status).toBe('indexed');

    const edited = await request(app)
      .patch(`/ai/memory/${memory.id}`)
      .set('Authorization', auth(config))
      .send({ statement: 'Increase repeat purchases by 20 percent.' });
    expect(edited.body.data.memory.statement).toBe('Increase repeat purchases by 20 percent.');

    const list = await request(app).get('/ai/memory?status=active').set('Authorization', auth(config));
    expect(list.body.data.memories).toHaveLength(1);

    const removed = await request(app)
      .delete(`/ai/memory/${memory.id}`)
      .set('Authorization', auth(config));
    expect(removed.status).toBe(200);
    expect(runtime.store.getDocument(memoryDocumentId(memory.id))?.status).toBe('deleted');
    expect(runtime.store.getMemory(memory.id)?.status).toBe('deleted');

    const after = await request(app).get('/ai/memory').set('Authorization', auth(config));
    expect(after.body.data.memories).toHaveLength(0);
  });

  it('rejects invalid memory status filters', async () => {
    const { app, config } = buildApp();
    const response = await request(app)
      .get('/ai/memory?status=bogus')
      .set('Authorization', auth(config));
    expect(response.status).toBe(400);
  });
});
