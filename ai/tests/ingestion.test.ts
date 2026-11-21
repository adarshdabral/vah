import { mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { syncDocuments } from '../src/ingestion/pipeline.js';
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
