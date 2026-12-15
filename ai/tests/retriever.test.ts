import { describe, expect, it } from 'vitest';
import { retrieve, retrieveBusinessAware, sourceTypeOf } from '../src/retrieval/retriever.js';
import type { RetrievedChunk } from '../src/vector/pinecone-client.js';
import { DocumentStore } from '../src/storage/database.js';
import { fakeEmbedder, fakeVectorStore, makeConfig } from './helpers.js';

function seedStore(): DocumentStore {
  const store = new DocumentStore(':memory:');
  const timestamp = '2026-11-21T00:00:00.000Z';
  store.saveDocument({
    id: 'doc-1',
    relativePath: 'policy.txt',
    name: 'policy.txt',
    fileType: 'txt',
    checksum: 'abc',
    size: 100,
    status: 'indexed',
    chunkCount: 1,
    error: null,
    discoveredAt: timestamp,
    indexedAt: timestamp,
    updatedAt: timestamp
  });
  store.replaceChunks([{
    chunkId: 'doc-1:0',
    documentId: 'doc-1',
    chunkIndex: 0,
    pageNumber: null,
    text: 'The complete chunk includes the final section about vacation entitlement.',
    excerpt: 'The complete chunk includes the final',
    checksum: 'abc',
    embeddingModel: 'nomic-embed-text',
    createdAt: timestamp
  }]);
  return store;
}

describe('retrieval hydration', () => {
  it('keeps uploaded-file evidence ahead of business knowledge and defaults legacy vectors to files', async () => {
    const store = seedStore();
    const timestamp = '2026-11-21T00:00:00.000Z';
    const virtual: Array<{ id: string; sourceType: 'business_profile' | 'business_memory' }> = [
      { id: 'business-profile', sourceType: 'business_profile' },
      { id: 'business-memory:1', sourceType: 'business_memory' }
    ];
    for (const item of virtual) {
      store.saveDocument({
        id: item.id,
        relativePath: `__virtual__/${item.id}`,
        name: item.id,
        fileType: 'virtual',
        sourceType: item.sourceType,
        checksum: item.id,
        size: 10,
        status: 'indexed',
        chunkCount: 1,
        error: null,
        discoveredAt: timestamp,
        indexedAt: timestamp,
        updatedAt: timestamp
      });
      store.replaceChunks([{
        chunkId: `${item.id}:0`,
        documentId: item.id,
        chunkIndex: 0,
        pageNumber: null,
        text: `${item.sourceType} evidence about the target market and returns.`,
        excerpt: `${item.sourceType} evidence about the target market and returns.`,
        checksum: item.id,
        embeddingModel: 'nomic-embed-text',
        createdAt: timestamp
      }]);
    }

    const vectorStore = fakeVectorStore();
    const vector = (id: string, score: number, sourceType?: string): RetrievedChunk => ({
      id,
      score,
      metadata: {
        documentId: id.split(':')[0],
        documentName: id,
        fileType: 'txt',
        ...(sourceType ? { sourceType } : {}),
        chunkId: id,
        chunkIndex: 0,
        pageNumber: -1,
        checksum: 'abc',
        embeddingModel: 'nomic-embed-text',
        excerpt: 'evidence about the target market and returns'
      }
    });

    vectorStore.query = async (_values, _topK, filter) => {
      if (filter && typeof filter === 'object') {
        return [vector('business-profile:0', 0.97, 'business_profile'), vector('business-memory:1:0', 0.93, 'business_memory')];
      }
      // Legacy doc-1:0 has no sourceType; the business vector attempts to crowd it out.
      return [vector('business-profile:0', 0.97, 'business_profile'), vector('doc-1:0', 0.8)];
    };

    const result = await retrieveBusinessAware(
      makeConfig(),
      fakeEmbedder(),
      vectorStore,
      store,
      'target market returns',
      [],
      2,
      0.5,
      2
    );

    expect(result.candidates.map((candidate) => candidate.id)).toEqual([
      'doc-1:0',
      'business-profile:0',
      'business-memory:1:0'
    ]);
    expect(result.fileAboveThreshold).toHaveLength(1);
    expect(result.businessAboveThreshold).toHaveLength(2);
    expect(sourceTypeOf(result.candidates[0])).toBe('file');
    store.close();
  });

  it('adds full local text to retrieved candidates and filters stale ids', async () => {
    const store = seedStore();
    const vectorStore = fakeVectorStore();
    vectorStore.query = async () => [
      {
        id: 'doc-1:0',
        score: 0.9,
        metadata: {
          documentId: 'doc-1',
          documentName: 'policy.txt',
          fileType: 'txt',
          chunkId: 'doc-1:0',
          chunkIndex: 0,
          pageNumber: -1,
          checksum: 'abc',
          embeddingModel: 'nomic-embed-text',
          excerpt: 'The complete chunk includes the final'
        }
      },
      {
        id: 'doc-1:99',
        score: 0.99,
        metadata: {
          documentId: 'doc-1',
          documentName: 'policy.txt',
          fileType: 'txt',
          chunkId: 'doc-1:99',
          chunkIndex: 99,
          pageNumber: -1,
          checksum: 'abc',
          embeddingModel: 'nomic-embed-text',
          excerpt: 'stale vector'
        }
      }
    ];

    const result = await retrieve(makeConfig(), fakeEmbedder(), vectorStore, store, 'vacation entitlement');
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0].metadata.fullText).toContain('vacation entitlement');
    expect(result.aboveThreshold).toHaveLength(1);
    store.close();
  });
});
