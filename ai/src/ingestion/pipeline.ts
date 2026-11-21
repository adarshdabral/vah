import type { Config } from '../config.js';
import { chunkPages } from '../chunking/recursive-splitter.js';
import { cleanText } from '../parsing/clean.js';
import { parseDocument } from '../parsing/index.js';
import { type ChunkRecord, type DocumentRecord, DocumentStore } from '../storage/database.js';
import type { Embedder } from '../embeddings/ollama-embedder.js';
import type { ChunkMetadata, VectorStore } from '../vector/pinecone-client.js';
import { discoverDocuments, type DiscoveredFile } from './discover.js';

const EXCERPT_LENGTH = 600;

export type IngestionSummary = {
  discovered: number;
  added: number;
  updated: number;
  unchanged: number;
  failed: number;
  deleted: number;
  documents: Array<{ id: string; name: string; status: string; error: string | null }>;
};

function now(): string {
  return new Date().toISOString();
}

function baseRecord(file: DiscoveredFile): DocumentRecord {
  const timestamp = now();
  return {
    id: file.id,
    relativePath: file.relativePath,
    name: file.name,
    fileType: file.extension.replace('.', ''),
    checksum: file.checksum,
    size: file.size,
    status: 'processing',
    chunkCount: 0,
    error: null,
    discoveredAt: timestamp,
    indexedAt: null,
    updatedAt: timestamp
  };
}

function metadataFor(
  chunk: { chunkId: string; chunkIndex: number; pageNumber: number | null; text: string },
  file: DiscoveredFile,
  embedder: Embedder
): ChunkMetadata {
  return {
    documentId: file.id,
    documentName: file.name,
    fileType: file.extension.replace('.', ''),
    chunkId: chunk.chunkId,
    chunkIndex: chunk.chunkIndex,
    pageNumber: chunk.pageNumber ?? -1,
    checksum: file.checksum,
    embeddingModel: embedder.model,
    excerpt: chunk.text.slice(0, EXCERPT_LENGTH)
  };
}

async function ingestFile(
  file: DiscoveredFile,
  existing: DocumentRecord | null,
  config: Config,
  store: DocumentStore,
  embedder: Embedder,
  vectorStore: VectorStore
): Promise<'added' | 'updated'> {
  const record = baseRecord(file);
  record.discoveredAt = existing?.discoveredAt ?? record.discoveredAt;
  record.status = 'processing';
  store.saveDocument(record);

  try {
    const pages = (await parseDocument(file.absolutePath, file.extension))
      .map((page) => ({ ...page, text: cleanText(page.text) }))
      .filter((page) => page.text.length > 0);
    if (pages.length === 0) throw new Error('No extractable text found');

    const chunks = chunkPages(pages, {
      chunkSize: config.CHUNK_SIZE,
      overlap: config.CHUNK_OVERLAP,
      documentId: file.id
    });
    if (chunks.length === 0) throw new Error('No chunks produced');

    const vectors = await embedder.embed(chunks.map((chunk) => chunk.text));
    const dimension = vectors[0].length;
    if (vectors.some((vector) => vector.length !== dimension)) {
      throw new Error('Embedding dimensions are inconsistent');
    }

    const metadata = chunks.map((chunk) => metadataFor(chunk, file, embedder));
    await vectorStore.deleteDocument(file.id);
    await vectorStore.upsert(vectors.map((values, index) => ({
      id: chunks[index].chunkId,
      values,
      metadata: metadata[index]
    })));

    const expectedIds = chunks.map((chunk) => chunk.chunkId);
    let storedIds = await vectorStore.existingIds(expectedIds);
    for (let attempt = 0; attempt < 10 && storedIds.size < expectedIds.length; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 300));
      storedIds = await vectorStore.existingIds(expectedIds);
    }
    if (storedIds.size !== expectedIds.length) {
      throw new Error(`Only ${storedIds.size} of ${expectedIds.length} vectors were verified`);
    }

    const timestamp = now();
    const chunkRecords: ChunkRecord[] = chunks.map((chunk, index) => ({
      chunkId: chunk.chunkId,
      documentId: file.id,
      chunkIndex: chunk.chunkIndex,
      pageNumber: chunk.pageNumber,
      text: chunk.text,
      excerpt: metadata[index].excerpt,
      checksum: file.checksum,
      embeddingModel: embedder.model,
      createdAt: timestamp
    }));
    store.replaceChunks(chunkRecords);

    record.status = 'indexed';
    record.chunkCount = chunkRecords.length;
    record.indexedAt = timestamp;
    record.updatedAt = timestamp;
    record.error = null;
    store.saveDocument(record);

    return existing ? 'updated' : 'added';
  } catch (error) {
    try {
      await vectorStore.deleteDocument(file.id);
    } catch {
      // The primary error is more informative; cleanup failure is recorded below.
    }
    record.status = 'failed';
    record.error = error instanceof Error ? error.message : String(error);
    record.updatedAt = now();
    store.saveDocument(record);
    throw error;
  }
}

export async function syncDocuments(
  config: Config,
  store: DocumentStore,
  embedder: Embedder,
  vectorStore: VectorStore,
  documentIds?: string[]
): Promise<IngestionSummary> {
  await vectorStore.ensureReady();
  const discovered = await discoverDocuments(config.DOCUMENTS_DIR);
  const selected = documentIds ? discovered.filter((file) => documentIds.includes(file.id)) : discovered;
  const existingRecords = store.listDocuments();
  const summary: IngestionSummary = {
    discovered: selected.length,
    added: 0,
    updated: 0,
    unchanged: 0,
    failed: 0,
    deleted: 0,
    documents: []
  };

  for (const file of selected) {
    const existing = store.getDocument(file.id) ?? null;
    const unchanged = existing?.status === 'indexed' && existing.checksum === file.checksum;

    if (unchanged) {
      summary.unchanged += 1;
      summary.documents.push({ id: file.id, name: file.name, status: 'indexed', error: null });
      continue;
    }

    try {
      const outcome = await ingestFile(file, existing, config, store, embedder, vectorStore);
      summary[outcome] += 1;
      summary.documents.push({ id: file.id, name: file.name, status: 'indexed', error: null });
    } catch (error) {
      summary.failed += 1;
      summary.documents.push({
        id: file.id,
        name: file.name,
        status: 'failed',
        error: error instanceof Error ? error.message : String(error)
      });
    }
  }

  if (!documentIds) {
    const discoveredIds = new Set(discovered.map((file) => file.id));
    for (const record of existingRecords) {
      if (discoveredIds.has(record.id) || record.status === 'deleted') continue;
      await vectorStore.deleteDocument(record.id);
      store.deleteChunks(record.id);
      store.saveDocument({ ...record, status: 'deleted', chunkCount: 0, error: null, updatedAt: now() });
      summary.deleted += 1;
    }
  }

  return summary;
}

export async function deleteDocument(
  documentId: string,
  store: DocumentStore,
  vectorStore: VectorStore
): Promise<{ documentId: string; status: 'deleted' }> {
  await vectorStore.deleteDocument(documentId);
  const record = store.getDocument(documentId);
  if (record) {
    store.deleteChunks(documentId);
    store.saveDocument({ ...record, status: 'deleted', chunkCount: 0, error: null, updatedAt: now() });
  }
  return { documentId, status: 'deleted' };
}
