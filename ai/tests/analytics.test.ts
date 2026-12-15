import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { makeConfig, makeRuntime } from './helpers.js';

const TIMESTAMP = '2026-12-11T00:00:00.000Z';

function fileDocument(overrides: {
  id: string;
  name: string;
  fileType: string;
  status?: 'indexed' | 'failed' | 'processing';
  chunkCount?: number;
}) {
  return {
    id: overrides.id,
    relativePath: overrides.name,
    name: overrides.name,
    fileType: overrides.fileType,
    sourceType: 'file' as const,
    checksum: overrides.id,
    size: 100,
    status: overrides.status ?? 'indexed',
    chunkCount: overrides.chunkCount ?? 0,
    error: null,
    discoveredAt: TIMESTAMP,
    indexedAt: overrides.status === 'indexed' ? TIMESTAMP : null,
    updatedAt: TIMESTAMP
  };
}

describe('categorised analytics', () => {
  it('groups Pinecone counts and indexed records into categories', async () => {
    const config = makeConfig();
    const runtime = makeRuntime(config);
    const store = runtime.store;

    runtime.vectorStore = {
      ...runtime.vectorStore,
      async stats() {
        return {
          totalRecordCount: 42,
          dimension: 768,
          namespaces: { __default__: { recordCount: 42 } }
        };
      }
    };

    store.saveDocument(fileDocument({ id: 'doc-orders', name: 'orders.csv', fileType: 'csv', chunkCount: 10 }));
    store.saveDocument(fileDocument({ id: 'doc-policy', name: 'policy.pdf', fileType: 'pdf', chunkCount: 4 }));
    store.saveDocument(fileDocument({ id: 'doc-broken', name: 'broken.docx', fileType: 'docx', status: 'failed' }));
    store.saveDocument({
      ...fileDocument({ id: 'business-profile', name: 'Business profile', fileType: 'business', chunkCount: 6 }),
      sourceType: 'business_profile'
    });
    store.saveDocument({
      ...fileDocument({ id: 'business-memory:1', name: 'Business memory', fileType: 'business', chunkCount: 1 }),
      sourceType: 'business_memory'
    });

    const memoryBase = {
      memoryType: 'fact',
      sourceConversationId: 'conv-1',
      sourceMessageIds: [],
      evidence: [],
      supersedesId: null,
      createdAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
      version: 1
    };
    store.saveMemory({ ...memoryBase, id: 'm-1', category: 'goal', statement: 'Grow.', normalizedStatement: 'grow', status: 'active', confidence: 0.9 });
    store.saveMemory({ ...memoryBase, id: 'm-2', category: 'goal', statement: 'Retain.', normalizedStatement: 'retain', status: 'candidate', confidence: 0.6 });
    store.saveMemory({ ...memoryBase, id: 'm-3', category: 'challenge', statement: 'Margins.', normalizedStatement: 'margins', status: 'conflict', confidence: 0.7 });

    const strategyBase = {
      problemOpportunity: 'Evidence',
      evidence: [],
      reasoning: 'Evidence',
      actions: [],
      expectedOutcome: 'Evidence',
      priority: 'High' as const,
      risks: [],
      assumptions: [],
      successMetrics: [],
      missingInformation: [],
      sourceRefs: [],
      model: 'test',
      createdAt: TIMESTAMP
    };
    store.saveStrategy({ ...strategyBase, id: 's-1', category: 'sales_growth', title: 'A', evidenceStatus: 'sufficient' });
    store.saveStrategy({ ...strategyBase, id: 's-2', category: 'sales_growth', title: 'B', evidenceStatus: 'insufficient' });
    store.saveStrategy({ ...strategyBase, id: 's-3', category: 'marketing_strategy', title: 'C', evidenceStatus: 'sufficient' });

    const app = createApp({ config, runtime, checkOllama: async () => true });
    const response = await request(app)
      .get('/ai/analytics')
      .set('Authorization', `Bearer ${config.AI_ENGINE_TOKEN}`);

    expect(response.status).toBe(200);
    const data = response.body.data;

    expect(data.pinecone).toMatchObject({
      indexName: config.PINECONE_INDEX_NAME,
      totalRecordCount: 42,
      dimension: 768,
      namespaces: [{ name: '__default__', recordCount: 42 }]
    });
    expect(data.totals).toMatchObject({
      indexedKnowledgeRecords: 42,
      indexedKnowledgeChunks: 21,
      uploadedFiles: 3,
      indexedFiles: 2,
      memories: 3,
      activeMemories: 1,
      strategies: 3
    });

    const sourceTypes = Object.fromEntries(data.categories.sourceType.map((item: { key: string; documents: number; indexed: number; chunks: number }) => [item.key, item]));
    expect(sourceTypes.file).toMatchObject({ documents: 3, indexed: 2, chunks: 14 });
    expect(sourceTypes.business_profile).toMatchObject({ documents: 1, indexed: 1, chunks: 6 });
    expect(sourceTypes.business_memory).toMatchObject({ documents: 1, indexed: 1, chunks: 1 });

    const byFileType = Object.fromEntries(data.categories.fileType.map((item: { key: string; documents: number; chunks: number }) => [item.key, item]));
    expect(byFileType.csv).toMatchObject({ documents: 1, chunks: 10 });
    expect(byFileType.pdf).toMatchObject({ documents: 1, chunks: 4 });
    expect(byFileType.docx).toMatchObject({ documents: 1, chunks: 0 });

    const memoryByCategory = Object.fromEntries(data.categories.memoryCategory.map((item: { category: string; total: number; active: number; pending: number }) => [item.category, item]));
    expect(memoryByCategory.goal).toMatchObject({ total: 2, active: 1, pending: 1 });
    expect(memoryByCategory.challenge).toMatchObject({ total: 1, active: 0, pending: 1 });

    const strategiesByCategory = Object.fromEntries(data.categories.strategyCategory.map((item: { category: string; total: number; sufficient: number; insufficient: number }) => [item.category, item]));
    expect(strategiesByCategory.sales_growth).toMatchObject({ total: 2, sufficient: 1, insufficient: 1 });
    expect(strategiesByCategory.marketing_strategy).toMatchObject({ total: 1, sufficient: 1, insufficient: 0 });
    expect(data.categories.strategyCategory).toHaveLength(5);

    expect(data.topDocuments.map((item: { name: string }) => item.name)).toEqual(['orders.csv', 'policy.pdf']);
    expect(data.categories.documentStatus).toEqual([
      { category: 'indexed', count: 2 },
      { category: 'processing', count: 0 },
      { category: 'failed', count: 1 },
      { category: 'deleted', count: 0 }
    ]);
  });

  it('returns zeroed categories on an empty knowledge base', async () => {
    const config = makeConfig();
    const runtime = makeRuntime(config);
    const app = createApp({ config, runtime, checkOllama: async () => true });

    const response = await request(app)
      .get('/ai/analytics')
      .set('Authorization', `Bearer ${config.AI_ENGINE_TOKEN}`);

    expect(response.status).toBe(200);
    const data = response.body.data;
    expect(data.pinecone.totalRecordCount).toBe(0);
    expect(data.pinecone.namespaces).toEqual([]);
    expect(data.totals.uploadedFiles).toBe(0);
    expect(data.totals.profileConfigured).toBe(false);
    expect(data.topDocuments).toEqual([]);
    expect(data.categories.strategyCategory).toHaveLength(5);
    expect(data.categories.sourceType.map((item: { chunks: number }) => item.chunks)).toEqual([0, 0, 0]);
  });
});
