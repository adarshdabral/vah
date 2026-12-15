import { createHash, randomUUID } from 'node:crypto';
import type { Config } from '../config.js';
import type { Embedder } from '../embeddings/ollama-embedder.js';
import { deleteDocument, ingestVirtualDocument } from '../ingestion/pipeline.js';
import type {
  BusinessMemoryRecord,
  DocumentStore,
  MemoryExtractionRun,
  MemoryStatus
} from '../storage/database.js';
import type { VectorStore } from '../vector/pinecone-client.js';
import {
  type ConversationTurnInput,
  extractMemoryCandidates,
  MEMORY_CATEGORY_LABELS,
  type MemoryCandidate,
  normalizeStatement
} from './extractor.js';

const AUTO_ACTIVATE_CONFIDENCE = 0.8;
const CORRECTION_MIN_CONFIDENCE = 0.7;
const SIMILARITY_THRESHOLD = 0.5;

export const MEMORY_DOCUMENT_PREFIX = 'business-memory:';

export function memoryDocumentId(memoryId: string): string {
  return `${MEMORY_DOCUMENT_PREFIX}${memoryId}`;
}

export function memoryChecksum(memory: BusinessMemoryRecord): string {
  return createHash('sha256').update(`${memory.statement}:${memory.updatedAt}:${memory.version}`).digest('hex');
}

function tokens(text: string): Set<string> {
  return new Set(text.split(' ').filter((token) => token.length > 2));
}

/** Jaccard similarity over normalized word tokens. */
export function statementSimilarity(a: string, b: string): number {
  const left = tokens(normalizeStatement(a));
  const right = tokens(normalizeStatement(b));
  if (left.size === 0 || right.size === 0) return 0;
  let intersection = 0;
  for (const token of left) {
    if (right.has(token)) intersection += 1;
  }
  return intersection / (left.size + right.size - intersection);
}

export type MemoryIndexResult = {
  indexed: boolean;
  error: string | null;
};

/** Active memories are indexed; every other status is removed from retrieval. */
export async function indexMemory(
  memory: BusinessMemoryRecord,
  config: Config,
  store: DocumentStore,
  embedder: Embedder,
  vectorStore: VectorStore
): Promise<MemoryIndexResult> {
  const documentId = memoryDocumentId(memory.id);

  if (memory.status !== 'active') {
    try {
      await deleteDocument(documentId, store, vectorStore);
      return { indexed: false, error: null };
    } catch (error) {
      return { indexed: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  const label = MEMORY_CATEGORY_LABELS[memory.category as keyof typeof MEMORY_CATEGORY_LABELS] ?? 'Business memory';
  try {
    await ingestVirtualDocument({
      id: documentId,
      relativePath: `__virtual__/business-memory/${memory.id}`,
      name: `Business memory — ${label}`,
      fileType: 'memory',
      sourceType: 'business_memory',
      checksum: memoryChecksum(memory),
      size: memory.statement.length,
      metadata: {
        sourceType: 'business_memory',
        memoryId: memory.id,
        sourceConversationId: memory.sourceConversationId,
        memoryCategory: memory.category
      },
      pages: [{
        pageNumber: null,
        text: `Business memory — ${label}\n${memory.statement}`
      }]
    }, config, store, embedder, vectorStore);

    const stored = store.getDocument(documentId);
    return { indexed: stored?.status === 'indexed', error: stored?.error ?? null };
  } catch (error) {
    return { indexed: false, error: error instanceof Error ? error.message : String(error) };
  }
}

type PersistResult = {
  memory: BusinessMemoryRecord;
  indexError: string | null;
  deduplicated: boolean;
};

async function persistCandidate(
  candidate: MemoryCandidate,
  input: ConversationTurnInput,
  config: Config,
  store: DocumentStore,
  embedder: Embedder,
  vectorStore: VectorStore
): Promise<PersistResult> {
  const normalized = normalizeStatement(candidate.statement);
  const timestamp = new Date().toISOString();

  const exact = store.findMemoryByNormalizedStatement(normalized);
  if (exact) {
    const messageIds = [...new Set([...exact.sourceMessageIds, ...candidate.evidence.map((item) => item.messageId)])];
    const evidence = [...exact.evidence, ...candidate.evidence];
    const updated: BusinessMemoryRecord = {
      ...exact,
      confidence: Math.max(exact.confidence, candidate.confidence),
      sourceMessageIds: messageIds,
      evidence,
      updatedAt: timestamp,
      version: exact.version + 1
    };
    store.saveMemory(updated);
    return { memory: updated, indexError: null, deduplicated: true };
  }

  const active = store.listMemories({ status: 'active' });

  let supersedesId: string | null = null;
  if (candidate.isCorrection && candidate.confidence >= CORRECTION_MIN_CONFIDENCE) {
    const targetText = candidate.supersedesStatement ?? candidate.statement;
    const ranked = active
      .map((memory) => ({
        memory,
        score: Math.max(
          statementSimilarity(targetText, memory.statement),
          statementSimilarity(candidate.statement, memory.statement)
        )
      }))
      .filter((item) => normalizeStatement(item.memory.statement) === normalizeStatement(targetText) ||
        item.score >= SIMILARITY_THRESHOLD)
      .sort((a, b) => b.score - a.score);
    supersedesId = ranked[0]?.memory.id ?? null;
  }

  let conflict = false;
  let conflictId: string | null = null;
  if (!candidate.isCorrection) {
    const contradiction = active
      .filter((memory) => memory.category === candidate.category && memory.id !== supersedesId)
      .map((memory) => ({ memory, score: statementSimilarity(candidate.statement, memory.statement) }))
      .filter((item) => item.score >= SIMILARITY_THRESHOLD)
      .sort((a, b) => b.score - a.score)[0];
    if (contradiction) {
      conflict = true;
      conflictId = contradiction.memory.id;
    }
  }

  let status: MemoryStatus;
  if (conflict) {
    status = 'conflict';
  } else if (candidate.confidence >= AUTO_ACTIVATE_CONFIDENCE) {
    status = 'active';
  } else {
    status = 'candidate';
  }

  const record: BusinessMemoryRecord = {
    id: randomUUID(),
    category: candidate.category,
    memoryType: candidate.category,
    statement: candidate.statement,
    normalizedStatement: normalized,
    status,
    confidence: candidate.confidence,
    sourceConversationId: input.conversationId,
    sourceMessageIds: candidate.evidence.map((item) => item.messageId),
    evidence: candidate.evidence,
    supersedesId,
    createdAt: timestamp,
    updatedAt: timestamp,
    version: 1
  };

  let indexError: string | null = null;

  if (supersedesId) {
    const previous = store.getMemory(supersedesId);
    if (previous) {
      store.saveMemory({
        ...previous,
        status: 'superseded',
        updatedAt: timestamp,
        version: previous.version + 1
      });
      const result = await indexMemory(
        { ...previous, status: 'superseded', updatedAt: timestamp, version: previous.version + 1 },
        config,
        store,
        embedder,
        vectorStore
      );
      if (result.error) indexError = result.error;
    }
  }

  // A contradiction never overwrites the active memory automatically. The new
  // statement is preserved for admin review with the conflicting memory id.
  if (conflict && conflictId) {
    record.supersedesId = null;
    record.evidence = [...record.evidence, { conflictingMemoryId: conflictId }];
  }

  store.saveMemory(record);

  if (status === 'active') {
    const indexed = await indexMemory(record, config, store, embedder, vectorStore);
    if (indexed.error) indexError = indexed.error;
  }

  return { memory: record, indexError, deduplicated: false };
}

export type MemoryAnalysisResult = {
  run: MemoryExtractionRun;
  created: BusinessMemoryRecord[];
  skipped: boolean;
};

/**
 * Processes a completed conversation turn. Runs are idempotent per assistant
 * message so retries cannot create duplicate memories.
 */
export async function analyzeConversation(
  input: ConversationTurnInput,
  config: Config,
  store: DocumentStore,
  embedder: Embedder,
  vectorStore: VectorStore,
  fetchImpl: typeof fetch = fetch
): Promise<MemoryAnalysisResult> {
  const existing = store.getMemoryRunByAssistantMessage(input.assistantMessageId);
  if (existing && existing.status !== 'failed') {
    return { run: existing, created: [], skipped: true };
  }

  const timestamp = new Date().toISOString();
  const run: MemoryExtractionRun = {
    id: randomUUID(),
    conversationId: input.conversationId,
    assistantMessageId: input.assistantMessageId,
    status: 'running',
    error: null,
    createdAt: existing?.createdAt ?? timestamp,
    updatedAt: timestamp
  };
  store.saveMemoryRun(run);

  try {
    const candidates = await extractMemoryCandidates(config, input, fetchImpl);
    const created: BusinessMemoryRecord[] = [];
    let indexError: string | null = null;

    for (const candidate of candidates) {
      const result = await persistCandidate(candidate, input, config, store, embedder, vectorStore);
      if (!result.deduplicated) created.push(result.memory);
      if (result.indexError) indexError = result.indexError;
    }

    const completed: MemoryExtractionRun = {
      ...run,
      status: 'completed',
      error: indexError,
      updatedAt: new Date().toISOString()
    };
    store.saveMemoryRun(completed);
    return { run: completed, created, skipped: false };
  } catch (error) {
    const failed: MemoryExtractionRun = {
      ...run,
      status: 'failed',
      error: error instanceof Error ? error.message : String(error),
      updatedAt: new Date().toISOString()
    };
    store.saveMemoryRun(failed);
    return { run: failed, created: [], skipped: false };
  }
}
