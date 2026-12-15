import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { DocumentStore } from '../src/storage/database.js';
import {
  generateStrategy,
  STRATEGY_CATEGORIES
} from '../src/strategy/generator.js';
import type { RetrievedChunk } from '../src/vector/pinecone-client.js';
import { fakeEmbedder, fakeVectorStore, makeConfig, makeRuntime } from './helpers.js';

const TIMESTAMP = '2026-11-21T00:00:00.000Z';

const SOURCE_TEXTS = [
  'Revenue for the last quarter reached 10000 dollars across the online store channel.',
  'Conversion rate was 2.5 percent and average order value was 45 dollars for returning customers.',
  'The top product category accounted for 60 percent of total revenue across 120 orders.',
  'Marketing spend was 1500 dollars and customer acquisition cost was 12 dollars on average.'
];

function seedFileDocument(store: DocumentStore): RetrievedChunk[] {
  store.saveDocument({
    id: 'doc-sales',
    relativePath: 'sales.csv',
    name: 'sales.csv',
    fileType: 'csv',
    sourceType: 'file',
    checksum: 'sales-checksum',
    size: 500,
    status: 'indexed',
    chunkCount: SOURCE_TEXTS.length,
    error: null,
    discoveredAt: TIMESTAMP,
    indexedAt: TIMESTAMP,
    updatedAt: TIMESTAMP
  });
  store.replaceChunks(SOURCE_TEXTS.map((text, index) => ({
    chunkId: `doc-sales:${index}`,
    documentId: 'doc-sales',
    chunkIndex: index,
    pageNumber: -1,
    text,
    excerpt: text,
    checksum: 'sales-checksum',
    embeddingModel: 'test-embed',
    createdAt: TIMESTAMP
  })));

  return SOURCE_TEXTS.map((text, index) => ({
    id: `doc-sales:${index}`,
    score: 0.9,
    metadata: {
      documentId: 'doc-sales',
      documentName: 'sales.csv',
      fileType: 'csv',
      sourceType: 'file',
      chunkId: `doc-sales:${index}`,
      chunkIndex: index,
      pageNumber: -1,
      checksum: 'sales-checksum',
      embeddingModel: 'test-embed',
      excerpt: text
    }
  }));
}

function vectorStoreReturning(chunks: RetrievedChunk[]) {
  const store = fakeVectorStore();
  store.query = async () => chunks;
  return store;
}

function llmReturning(output: Record<string, unknown>): typeof fetch {
  return (async () => ({
    ok: true,
    json: async () => ({ message: { content: JSON.stringify(output) } })
  })) as unknown as typeof fetch;
}

const validOutput = {
  title: 'Increase repeat purchase revenue',
  problemOpportunity: 'Returning customers convert and spend well, so retention is the clearest growth lever.',
  evidence: [
    { claim: 'Revenue for the last quarter reached 10000 dollars across the online store channel.', sourceId: 'S1' },
    { claim: 'Conversion rate was 2.5 percent and average order value was 45 dollars.', sourceId: 'S2' }
  ],
  reasoning: 'The retrieved data shows strong revenue and conversion with a measurable average order value.',
  actions: [
    { title: 'Launch a post-purchase loyalty email', description: 'Target returning customers with a repeat-purchase incentive.', priority: 'High' },
    'Add a bundled product recommendation to the checkout flow.'
  ],
  expectedOutcome: 'Improve repeat purchase behavior. No specific revenue outcome is guaranteed.',
  priority: 'High' as const,
  risks: ['Discounts could reduce margin'],
  assumptions: ['The reported period is representative of normal trading'],
  successMetrics: ['Repeat purchase rate', 'Average order value']
};

function setup() {
  const config = makeConfig();
  const store = new DocumentStore(':memory:');
  const chunks = seedFileDocument(store);
  return { config, store, chunks, embedder: fakeEmbedder(), vectorStore: vectorStoreReturning(chunks) };
}

describe('strategy categories and generation', () => {
  it('exposes exactly five strategy categories', () => {
    expect(STRATEGY_CATEGORIES.map((category) => category.value)).toEqual([
      'sales_growth',
      'product_strategy',
      'customer_retention',
      'inventory_optimization',
      'marketing_strategy'
    ]);
  });

  it('generates an evidence-traceable strategy from grounded sources', async () => {
    const { config, store, embedder, vectorStore } = setup();
    try {
      const result = await generateStrategy(
        { category: 'marketing_strategy' },
        config,
        store,
        embedder,
        vectorStore,
        llmReturning(validOutput)
      );

      expect(result.strategy.evidenceStatus).toBe('sufficient');
      expect(result.strategy.evidence).toHaveLength(2);
      expect(result.strategy.sourceRefs).toHaveLength(2);
      expect(result.strategy.priority).toBe('High');
      expect(result.strategy.missingInformation.length).toBeGreaterThan(0);
      expect(result.sources.map((source) => source.sourceId)).toContain('S1');

      const refs = result.strategy.sourceRefs as Array<Record<string, unknown>>;
      expect(refs[0]).toMatchObject({ documentId: 'doc-sales', sourceType: 'file' });
    } finally {
      store.close();
    }
  });

  it('rejects fabricated numbers and persists an insufficient-evidence result', async () => {
    const { config, store, embedder, vectorStore } = setup();
    try {
      const result = await generateStrategy(
        { category: 'sales_growth' },
        config,
        store,
        embedder,
        vectorStore,
        llmReturning({
          ...validOutput,
          evidence: [
            { claim: 'Revenue for the last quarter reached 999999 dollars.', sourceId: 'S1' }
          ]
        })
      );

      expect(result.strategy.evidenceStatus).toBe('insufficient');
      expect(result.strategy.evidence).toEqual([]);
      expect(result.strategy.sourceRefs).toEqual([]);
      expect(result.strategy.missingInformation.length).toBeGreaterThan(0);
    } finally {
      store.close();
    }
  });

  it('reports insufficient data honestly when nothing is indexed', async () => {
    const config = makeConfig();
    const store = new DocumentStore(':memory:');
    try {
      const result = await generateStrategy(
        { category: 'inventory_optimization', focus: 'reduce stockouts' },
        config,
        store,
        fakeEmbedder(),
        fakeVectorStore(),
        llmReturning(validOutput)
      );

      expect(result.strategy.evidenceStatus).toBe('insufficient');
      expect(result.strategy.reasoning).toMatch(/not sufficient|No relevant/i);
      expect(result.strategy.missingInformation.some((item) => /profile/i.test(item))).toBe(true);
      expect(result.strategy.priority).toBe('Low');
    } finally {
      store.close();
    }
  });
});

describe('strategy API persistence and history', () => {
  function buildApp() {
    const config = makeConfig();
    const runtime = makeRuntime(config);
    const chunks = seedFileDocument(runtime.store);
    runtime.vectorStore.query = async () => chunks;
    const app = createApp({ config, runtime, checkOllama: async () => true });
    return { app, config, runtime };
  }

  function auth(config: { AI_ENGINE_TOKEN: string }) {
    return `Bearer ${config.AI_ENGINE_TOKEN}`;
  }

  it('persists generated strategies, lists history and deletes on request', async () => {
    const { app, config } = buildApp();
    vi.stubGlobal('fetch', llmReturning(validOutput));

    const generated = await request(app)
      .post('/ai/strategies/generate')
      .set('Authorization', auth(config))
      .send({ category: 'customer_retention', focus: 'repeat purchases' });
    expect(generated.status).toBe(201);
    const strategy = generated.body.data.strategy;
    expect(strategy.evidenceStatus).toBe('sufficient');

    const list = await request(app)
      .get('/ai/strategies')
      .set('Authorization', auth(config));
    expect(list.status).toBe(200);
    expect(list.body.data.categories).toHaveLength(5);
    expect(list.body.data.strategies).toHaveLength(1);

    const fetched = await request(app)
      .get(`/ai/strategies/${strategy.id}`)
      .set('Authorization', auth(config));
    expect(fetched.body.data.strategy.title).toBe(validOutput.title);

    const filtered = await request(app)
      .get('/ai/strategies?category=sales_growth')
      .set('Authorization', auth(config));
    expect(filtered.body.data.strategies).toHaveLength(0);

    const removed = await request(app)
      .delete(`/ai/strategies/${strategy.id}`)
      .set('Authorization', auth(config));
    expect(removed.body.data.deleted).toBe(true);

    const after = await request(app)
      .get('/ai/strategies')
      .set('Authorization', auth(config));
    expect(after.body.data.strategies).toHaveLength(0);

    vi.unstubAllGlobals();
  });

  it('validates categories and returns 404 for unknown strategies', async () => {
    const { app, config } = buildApp();

    const invalid = await request(app)
      .post('/ai/strategies/generate')
      .set('Authorization', auth(config))
      .send({ category: 'bogus' });
    expect(invalid.status).toBe(400);

    const missing = await request(app)
      .delete('/ai/strategies/missing')
      .set('Authorization', auth(config));
    expect(missing.status).toBe(404);
  });
});
