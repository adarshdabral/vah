import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { DocumentStore } from '../src/storage/database.js';
import { makeConfig, makeRuntime } from './helpers.js';

const TIMESTAMP = '2026-11-21T00:00:00.000Z';

describe('dashboard aggregation', () => {
  it('reports only real persisted documents, memories, profile and strategy state', async () => {
    const config = makeConfig();
    const runtime = makeRuntime(config);
    const store = runtime.store;
    const app = createApp({ config, runtime, checkOllama: async () => true });

    // One indexed file and one failed file.
    store.saveDocument({
      id: 'doc-a',
      relativePath: 'sales.csv',
      name: 'sales.csv',
      fileType: 'csv',
      sourceType: 'file',
      checksum: 'a',
      size: 100,
      status: 'indexed',
      chunkCount: 3,
      error: null,
      discoveredAt: TIMESTAMP,
      indexedAt: TIMESTAMP,
      updatedAt: TIMESTAMP
    });
    store.saveDocument({
      id: 'doc-b',
      relativePath: 'broken.pdf',
      name: 'broken.pdf',
      fileType: 'pdf',
      sourceType: 'file',
      checksum: 'b',
      size: 100,
      status: 'failed',
      chunkCount: 0,
      error: 'No extractable text found',
      discoveredAt: TIMESTAMP,
      indexedAt: null,
      updatedAt: TIMESTAMP
    });

    await request(app)
      .put('/ai/business/profile')
      .set('Authorization', `Bearer ${config.AI_ENGINE_TOKEN}`)
      .send({ businessName: 'Acme', overview: 'Outdoor gear' });

    const baseMemory = {
      category: 'goal',
      memoryType: 'goal',
      sourceConversationId: 'conv-1',
      sourceMessageIds: ['u1'],
      evidence: [],
      supersedesId: null,
      createdAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
      version: 1
    };
    store.saveMemory({ ...baseMemory, id: 'm-active', statement: 'Grow retention.', normalizedStatement: 'grow retention', status: 'active', confidence: 0.9 });
    store.saveMemory({ ...baseMemory, id: 'm-candidate', statement: 'Maybe expand to marketplaces.', normalizedStatement: 'maybe expand to marketplaces', status: 'candidate', confidence: 0.55 });
    store.saveMemory({ ...baseMemory, id: 'm-conflict', statement: 'Average order value is 60.', normalizedStatement: 'average order value is 60', status: 'conflict', confidence: 0.8 });

    const strategy = {
      id: 's-1',
      category: 'sales_growth',
      title: 'Grow repeat purchases',
      problemOpportunity: 'Evidence',
      evidence: [],
      reasoning: 'Evidence',
      actions: [],
      expectedOutcome: 'Evidence',
      priority: 'High',
      risks: [],
      assumptions: [],
      successMetrics: [],
      missingInformation: [],
      evidenceStatus: 'sufficient' as const,
      sourceRefs: [],
      model: 'test',
      createdAt: TIMESTAMP
    };
    store.saveStrategy(strategy);
    store.saveStrategy({ ...strategy, id: 's-2', category: 'marketing_strategy', evidenceStatus: 'insufficient', title: 'Insufficient' });

    const response = await request(app)
      .get('/ai/dashboard')
      .set('Authorization', `Bearer ${config.AI_ENGINE_TOKEN}`);
    expect(response.status).toBe(200);

    const data = response.body.data;
    expect(data.documents).toMatchObject({ total: 2, indexed: 1, failed: 1, chunks: 3 });
    expect(data.profile.configured).toBe(true);
    expect(data.profile.completedSections).toBe(2);
    expect(data.profile.indexed).toBe(true);

    expect(data.memories.total).toBe(3);
    expect(data.memories.needsReview).toBe(2);
    expect(data.memories.active).toBe(1);
    expect(data.memories.byStatus).toMatchObject({ active: 1, candidate: 1, conflict: 1, rejected: 0 });

    expect(data.strategies.total).toBe(2);
    expect(data.strategies.sufficient).toBe(1);
    expect(data.strategies.insufficient).toBe(1);
    expect(data.strategies.byCategory.sales_growth).toBe(1);
    expect(data.strategies.byCategory.product_strategy).toBe(0);
    expect(data.strategies.latestByCategory).toHaveLength(5);
    expect(data.strategies.latestByCategory.find((item: { category?: string } | null) => item?.category === 'sales_growth')).toMatchObject({ evidenceStatus: 'sufficient' });

    store.close();
  });

  it('groups uploaded files into type folders with per-file analytics', async () => {
    const config = makeConfig();
    const runtime = makeRuntime(config);
    const store = runtime.store;
    const app = createApp({ config, runtime, checkOllama: async () => true });
    const timestamp = '2026-12-11T00:00:00.000Z';

    const base = {
      relativePath: 'x',
      checksum: 'c',
      size: 1024,
      status: 'indexed' as const,
      chunkCount: 0,
      error: null,
      discoveredAt: timestamp,
      indexedAt: timestamp,
      updatedAt: timestamp,
      sourceType: 'file' as const
    };
    store.saveDocument({ ...base, id: 'f-csv', relativePath: 'orders.csv', name: 'orders.csv', fileType: 'csv', chunkCount: 10 });
    store.saveDocument({ ...base, id: 'f-xlsx', relativePath: 'catalog.xlsx', name: 'catalog.xlsx', fileType: 'xlsx', chunkCount: 5, size: 2048 });
    store.saveDocument({
      ...base, id: 'f-pdf', relativePath: 'report.pdf', name: 'report.pdf', fileType: 'pdf', chunkCount: 4,
      status: 'failed', indexedAt: null, error: 'No extractable text'
    });
    store.saveDocument({
      ...base, id: 'f-deleted', relativePath: 'old.txt', name: 'old.txt', fileType: 'txt', chunkCount: 0,
      status: 'deleted'
    });

    const response = await request(app)
      .get('/ai/dashboard')
      .set('Authorization', `Bearer ${config.AI_ENGINE_TOKEN}`);
    const data = response.body.data;

    expect(data.documents).toMatchObject({ total: 3, indexed: 2, failed: 1, chunks: 19 });

    const folders = data.folders as Array<{
      id: string;
      fileCount: number;
      indexedCount: number;
      chunks: number;
      bytes: number;
      files: Array<{ name: string; chunks: number; shareOfFolder: number; status: string }>;
    }>;
    expect(folders.map((folder) => folder.id)).toEqual(['spreadsheets', 'pdf']);

    const spreadsheets = folders[0];
    expect(spreadsheets).toMatchObject({ fileCount: 2, indexedCount: 2, chunks: 15, bytes: 3072 });
    expect(spreadsheets.files.map((file) => file.name)).toEqual(['orders.csv', 'catalog.xlsx']);
    expect(spreadsheets.files[0].shareOfFolder).toBeCloseTo(10 / 15);
    expect(spreadsheets.files[1].shareOfFolder).toBeCloseTo(5 / 15);

    const pdf = folders[1];
    expect(pdf).toMatchObject({ fileCount: 1, indexedCount: 0, chunks: 4 });
    expect(pdf.files[0]).toMatchObject({ name: 'report.pdf', status: 'failed', chunks: 4 });

    // Deleted rows are retained in SQLite but do not create a folder.
    expect(folders.some((folder) => folder.id === 'text')).toBe(false);

    store.close();
  });

  it('shows an empty, honest state before onboarding', async () => {
    const config = makeConfig();
    const runtime = makeRuntime(config);
    const app = createApp({ config, runtime, checkOllama: async () => true });

    const response = await request(app)
      .get('/ai/dashboard')
      .set('Authorization', `Bearer ${config.AI_ENGINE_TOKEN}`);
    expect(response.status).toBe(200);
    expect(response.body.data.profile).toMatchObject({ configured: false, completeness: 0, indexed: false });
    expect(response.body.data.documents).toMatchObject({ total: 0, indexed: 0, chunks: 0 });
    expect(response.body.data.folders).toEqual([]);
    expect(response.body.data.memories.total).toBe(0);
    expect(response.body.data.strategies.total).toBe(0);
  });
});

describe('DocumentStore conversation-independent dashboard inputs', () => {
  it('keeps virtual documents out of the uploaded-file counts', () => {
    const store = new DocumentStore(':memory:');
    try {
      const base = {
        relativePath: '__virtual__/x',
        fileType: 'memory',
        checksum: 'c',
        size: 1,
        status: 'indexed' as const,
        chunkCount: 1,
        error: null,
        discoveredAt: TIMESTAMP,
        indexedAt: TIMESTAMP,
        updatedAt: TIMESTAMP
      };
      store.saveDocument({ ...base, id: 'business-profile', name: 'Business profile', sourceType: 'business_profile' });
      store.saveDocument({ ...base, id: 'file-1', relativePath: 'file.csv', name: 'file.csv', fileType: 'csv', sourceType: 'file' });
      expect(store.listFileDocuments().map((document) => document.id)).toEqual(['file-1']);
    } finally {
      store.close();
    }
  });
});
