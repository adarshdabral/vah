import { mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ingestVirtualDocument, syncDocuments } from '../src/ingestion/pipeline.js';
import { discoverDocuments } from '../src/ingestion/discover.js';
import { documentIdForPath, sha256File } from '../src/ingestion/checksum.js';
import { DocumentStore } from '../src/storage/database.js';
import { fakeEmbedder, fakeVectorStore, makeConfig } from './helpers.js';

let directory: string;
const filePath = () => join(directory, 'guide.txt');

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'ka-ingest-'));
  await writeFile(filePath(), 'Section one explains the enrollment process.\n\nSection two lists the eligibility rules.', 'utf8');
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

function setup() {
  const config = makeConfig({ DOCUMENTS_DIR: directory });
  const store = new DocumentStore(':memory:');
  return { config, store, embedder: fakeEmbedder(), vectorStore: fakeVectorStore() };
}

describe('document ingestion lifecycle', () => {
  it('discovers supported files with checksums and stable ids', async () => {
    const found = await discoverDocuments(directory);
    expect(found).toHaveLength(1);
    expect(found[0].name).toBe('guide.txt');
    expect(found[0].id).toBe(documentIdForPath('guide.txt'));
    expect(found[0].checksum).toBe(await sha256File(filePath()));
  });

  it('never deletes virtual business documents during a full file sync', async () => {
    const { config, store, embedder, vectorStore } = setup();
    try {
      await ingestVirtualDocument({
        id: 'business-profile',
        relativePath: '__virtual__/business-profile',
        name: 'Business profile',
        fileType: 'profile',
        sourceType: 'business_profile',
        checksum: 'profile-checksum',
        size: 10,
        pages: [{ pageNumber: null, text: 'Business overview: premium outdoor equipment retailer.' }]
      }, config, store, embedder, vectorStore);

      await ingestVirtualDocument({
        id: 'business-memory:1',
        relativePath: '__virtual__/business-memory/1',
        name: 'Business memory',
        fileType: 'memory',
        sourceType: 'business_memory',
        checksum: 'memory-checksum',
        size: 10,
        metadata: { memoryId: 'memory-1', memoryCategory: 'business_fact' },
        pages: [{ pageNumber: null, text: 'Business fact: the target market is independent gyms.' }]
      }, config, store, embedder, vectorStore);

      const summary = await syncDocuments(config, store, embedder, vectorStore);
      expect(summary).toMatchObject({ added: 1, deleted: 0 });

      const profile = store.getDocument('business-profile');
      expect(profile?.sourceType).toBe('business_profile');
      expect(profile?.status).toBe('indexed');
      expect(store.getChunks('business-profile').length).toBeGreaterThan(0);

      const memory = store.getDocument('business-memory:1');
      expect(memory?.sourceType).toBe('business_memory');
      expect(memory?.status).toBe('indexed');
      expect(store.getChunks('business-memory:1').length).toBeGreaterThan(0);

      // A later full sync after the physical file is removed must still preserve
      // virtual records while deleting the file record.
      await unlink(filePath());
      const next = await syncDocuments(config, store, embedder, vectorStore);
      expect(next).toMatchObject({ deleted: 1 });
      expect(store.getDocument('business-profile')?.status).toBe('indexed');
      expect(store.getDocument('business-memory:1')?.status).toBe('indexed');
    } finally {
      store.close();
    }
  });

  it('ingests, skips unchanged, reindexes modified and cleans up deleted files', async () => {
    const { config, store, embedder, vectorStore } = setup();
    try {
      const first = await syncDocuments(config, store, embedder, vectorStore);
      expect(first).toMatchObject({ discovered: 1, added: 1, unchanged: 0, failed: 0 });
      const document = store.getDocumentByPath('guide.txt');
      expect(document?.status).toBe('indexed');
      expect(store.getChunks(document!.id).length).toBeGreaterThan(0);

      const second = await syncDocuments(config, store, embedder, vectorStore);
      expect(second).toMatchObject({ added: 0, unchanged: 1, failed: 0 });

      await writeFile(filePath(), `${await readFile(filePath(), 'utf8')}\n\nSection three describes renewal.`, 'utf8');
      const third = await syncDocuments(config, store, embedder, vectorStore);
      expect(third).toMatchObject({ updated: 1, failed: 0 });

      await unlink(filePath());
      const fourth = await syncDocuments(config, store, embedder, vectorStore);
      expect(fourth).toMatchObject({ deleted: 1 });
      expect(store.getDocumentByPath('guide.txt')?.status).toBe('deleted');
    } finally {
      store.close();
    }
  });
});
