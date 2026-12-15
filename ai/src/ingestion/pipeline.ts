import type { Config } from '../config.js';
import { chunkPages } from '../chunking/recursive-splitter.js';
import { cleanText } from '../parsing/clean.js';
import { parseDocument } from '../parsing/index.js';
import type { ParsedPage } from '../parsing/types.js';
import {
  type ChunkRecord,
  type DocumentRecord,
  DocumentStore,
  type KnowledgeSourceType
} from '../storage/database.js';
import type { Embedder } from '../embeddings/ollama-embedder.js';
import type { ChunkMetadata, VectorStore } from '../vector/pinecone-client.js';
import { discoverDocuments } from './discover.js';
import { ensureDatasetFromFile, ingestDatasetFromFile } from './datasets.js';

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

/**
 * Extra Pinecone metadata used to distinguish virtual business knowledge from
 * ordinary uploaded files. Only defined values are written.
 */
export type KnowledgeMetadata = {
  sourceType?: KnowledgeSourceType;
  memoryId?: string;
  sourceConversationId?: string;
  profileVersion?: number;
  memoryCategory?: string;
};

export type IngestionTarget = {
  id: string;
  relativePath: string;
  name: string;
  fileType: string;
  sourceType: KnowledgeSourceType;
  checksum: string;
  size: number;
  metadata?: KnowledgeMetadata;
};

export type VirtualDocumentInput = IngestionTarget & {
  pages: ParsedPage[];
};

function now(): string {
  return new Date().toISOString();
}

function metadataFor(
  chunk: { chunkId: string; chunkIndex: number; pageNumber: number | null; text: string },
  target: IngestionTarget,
  embedder: Embedder
): ChunkMetadata {
  const metadata: ChunkMetadata = {
    documentId: target.id,
    documentName: target.name,
    fileType: target.fileType,
    sourceType: target.sourceType,
    chunkId: chunk.chunkId,
    chunkIndex: chunk.chunkIndex,
    pageNumber: chunk.pageNumber ?? -1,
    checksum: target.checksum,
    embeddingModel: embedder.model,
    excerpt: chunk.text.slice(0, EXCERPT_LENGTH)
  };

  const extra = target.metadata;
  if (extra?.memoryId) metadata.memoryId = extra.memoryId;
  if (extra?.sourceConversationId) metadata.sourceConversationId = extra.sourceConversationId;
  if (typeof extra?.profileVersion === 'number') metadata.profileVersion = extra.profileVersion;
  if (extra?.memoryCategory) metadata.memoryCategory = extra.memoryCategory;

  return metadata;
}

/**
 * Shared ingestion core. The record is persisted before parsing so that parse
 * failures are always reflected in local state, matching the previous file
 * ingestion behaviour.
 */
async function ingestParsed(
  target: IngestionTarget,
  existing: DocumentRecord | null,
  loadPages: () => Promise<ParsedPage[]>,
  config: Config,
  store: DocumentStore,
  embedder: Embedder,
  vectorStore: VectorStore
): Promise<'added' | 'updated'> {
  const timestamp = now();
  const record: DocumentRecord = {
    id: target.id,
    relativePath: target.relativePath,
    name: target.name,
    fileType: target.fileType,
    sourceType: target.sourceType,
    checksum: target.checksum,
    size: target.size,
    status: 'processing',
    chunkCount: 0,
    error: null,
    discoveredAt: existing?.discoveredAt ?? timestamp,
    indexedAt: null,
    updatedAt: timestamp
  };
  store.saveDocument(record);

  try {
    const pages = (await loadPages())
      .map((page) => ({ ...page, text: cleanText(page.text) }))
      .filter((page) => page.text.length > 0);
    if (pages.length === 0) throw new Error('No extractable text found');

    const chunks = chunkPages(pages, {
      chunkSize: config.CHUNK_SIZE,
      overlap: config.CHUNK_OVERLAP,
      documentId: target.id
    });
    if (chunks.length === 0) throw new Error('No chunks produced');

    const vectors = await embedder.embed(chunks.map((chunk) => chunk.text));
    const dimension = vectors[0].length;
    if (vectors.some((vector) => vector.length !== dimension)) {
      throw new Error('Embedding dimensions are inconsistent');
    }

    const metadata = chunks.map((chunk) => metadataFor(chunk, target, embedder));
    await vectorStore.deleteDocument(target.id);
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

    const indexedAt = now();
    const chunkRecords: ChunkRecord[] = chunks.map((chunk, index) => ({
      chunkId: chunk.chunkId,
      documentId: target.id,
      chunkIndex: chunk.chunkIndex,
      pageNumber: chunk.pageNumber,
      text: chunk.text,
      excerpt: metadata[index].excerpt,
      checksum: target.checksum,
      embeddingModel: embedder.model,
      createdAt: indexedAt
    }));
    store.replaceChunks(chunkRecords);

    record.status = 'indexed';
    record.chunkCount = chunkRecords.length;
    record.indexedAt = indexedAt;
    record.updatedAt = indexedAt;
    record.error = null;
    store.saveDocument(record);

    return existing ? 'updated' : 'added';
  } catch (error) {
    try {
      await vectorStore.deleteDocument(target.id);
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

async function ingestFile(
  file: { id: string; relativePath: string; absolutePath: string; name: string; extension: string; checksum: string; size: number },
  existing: DocumentRecord | null,
  config: Config,
  store: DocumentStore,
  embedder: Embedder,
  vectorStore: VectorStore
): Promise<'added' | 'updated'> {
  const target: IngestionTarget = {
    id: file.id,
    relativePath: file.relativePath,
    name: file.name,
    fileType: file.extension.replace('.', ''),
    sourceType: 'file',
    checksum: file.checksum,
    size: file.size
  };
  return ingestParsed(
    target,
    existing,
    () => parseDocument(file.absolutePath, file.extension),
    config,
    store,
    embedder,
    vectorStore
  );
}

/**
 * Ingests a virtual document (business profile or validated memory) into the
 * same documents/chunks tables and the existing Pinecone index. Virtual
 * documents never appear on disk and are excluded from file discovery.
 */
export async function ingestVirtualDocument(
  input: VirtualDocumentInput,
  config: Config,
  store: DocumentStore,
  embedder: Embedder,
  vectorStore: VectorStore
): Promise<'added' | 'updated'> {
  const existing = store.getDocument(input.id);
  return ingestParsed(input, existing, async () => input.pages, config, store, embedder, vectorStore);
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
  // Only physical files participate in sync-lifecycle decisions. Business
  // profiles and memories live in the same tables but must never be removed by
  // a full file sync.
  const existingRecords = store.listFileDocuments();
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
    const unchanged = existing?.status === 'indexed' &&
      existing.sourceType === 'file' &&
      existing.checksum === file.checksum;

    if (unchanged) {
      summary.unchanged += 1;
      summary.documents.push({ id: file.id, name: file.name, status: 'indexed', error: null });
      try {
        await ensureDatasetFromFile(file, store);
      } catch {
        // Dataset backfill is best-effort; the document itself is already indexed.
      }
      continue;
    }

    try {
      const outcome = await ingestFile(file, existing, config, store, embedder, vectorStore);
      summary[outcome] += 1;
      summary.documents.push({ id: file.id, name: file.name, status: 'indexed', error: null });
      try {
        await ingestDatasetFromFile(file, store);
      } catch {
        // Dataset extraction is best-effort and must not fail the RAG ingestion.
      }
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
      store.deleteDataset(record.id);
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
