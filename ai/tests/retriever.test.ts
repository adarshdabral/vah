import { describe, expect, it } from 'vitest';
import { retrieve } from '../src/retrieval/retriever.js';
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
