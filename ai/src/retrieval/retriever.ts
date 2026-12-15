import type { Config } from '../config.js';
import type { Embedder } from '../embeddings/ollama-embedder.js';
import type { DocumentStore } from '../storage/database.js';
import type { RetrievedChunk, VectorStore } from '../vector/pinecone-client.js';

export type RetrievalResult = {
  candidates: RetrievedChunk[];
  aboveThreshold: RetrievedChunk[];
};

export type KnowledgeSourceType = 'file' | 'business_profile' | 'business_memory';

/**
 * Vectors written before source typing existed have no sourceType. Treat them
 * as uploaded-file evidence so existing indexes keep working.
 */
export function sourceTypeOf(chunk: RetrievedChunk): KnowledgeSourceType {
  const value = chunk.metadata.sourceType;
  if (value === 'business_profile' || value === 'business_memory') return value;
  return 'file';
}

function hydrate(store: DocumentStore, candidates: RetrievedChunk[]): RetrievedChunk[] {
  const localChunks = new Map(
    store.getChunksByIds(candidates.map((candidate) => candidate.id)).map((chunk) => [chunk.chunkId, chunk])
  );
  const valid: RetrievedChunk[] = [];
  for (const candidate of candidates) {
    const local = localChunks.get(candidate.id);
    if (!local) continue;
    valid.push({ ...candidate, metadata: { ...candidate.metadata, fullText: local.text } });
  }
  return valid;
}

function dedupe(candidates: RetrievedChunk[]): RetrievedChunk[] {
  const seen = new Set<string>();
  return candidates.filter((candidate) => {
    if (seen.has(candidate.id)) return false;
    seen.add(candidate.id);
    return true;
  });
}

export async function retrieve(
  config: Config,
  embedder: Embedder,
  vectorStore: VectorStore,
  store: DocumentStore,
  query: string,
  documentIds: string[] = [],
  topK = config.RETRIEVAL_TOP_K,
  similarityThreshold = config.SIMILARITY_THRESHOLD
): Promise<RetrievalResult> {
  const [queryVector] = await embedder.embed([query]);
  const allResults: RetrievedChunk[] = [];

  if (documentIds.length === 0) {
    allResults.push(...await vectorStore.query(queryVector, topK));
  } else {
    for (const documentId of documentIds) {
      allResults.push(...await vectorStore.query(queryVector, topK, documentId));
    }
  }

  const candidates = dedupe(allResults)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  const valid = hydrate(store, candidates);
  const aboveThreshold = valid.filter((candidate) => candidate.score >= similarityThreshold);

  return { candidates: valid, aboveThreshold };
}

export type BusinessAwareRetrievalResult = RetrievalResult & {
  fileAboveThreshold: RetrievedChunk[];
  businessAboveThreshold: RetrievedChunk[];
};

/**
 * Business-aware retrieval keeps uploaded-file evidence as the primary source
 * while allowing the profile and active memories to supplement it. Uploaded
 * documents are always given their full topK budget; business knowledge is
 * capped so it cannot crowd out document evidence.
 */
export async function retrieveBusinessAware(
  config: Config,
  embedder: Embedder,
  vectorStore: VectorStore,
  store: DocumentStore,
  query: string,
  documentIds: string[] = [],
  topK = config.RETRIEVAL_TOP_K,
  similarityThreshold = config.SIMILARITY_THRESHOLD,
  businessLimit = 3
): Promise<BusinessAwareRetrievalResult> {
  const [queryVector] = await embedder.embed([query]);
  const raw: RetrievedChunk[] = [];

  if (documentIds.length > 0) {
    for (const documentId of documentIds) {
      raw.push(...await vectorStore.query(queryVector, topK, documentId));
    }
  } else {
    // A wider pool preserves legacy vectors that predate source typing.
    raw.push(...await vectorStore.query(queryVector, Math.max(topK * 3, topK)));
    if (businessLimit > 0) {
      const business = await vectorStore.query(queryVector, businessLimit, {
        sourceTypes: ['business_profile', 'business_memory']
      });
      raw.push(...business);
    }
  }

  const unique = dedupe(raw);
  const files = unique
    .filter((candidate) => sourceTypeOf(candidate) === 'file')
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
  const business = documentIds.length > 0 || businessLimit <= 0
    ? []
    : unique
      .filter((candidate) => sourceTypeOf(candidate) !== 'file')
      .sort((a, b) => b.score - a.score)
      .slice(0, businessLimit);

  // Uploaded-file evidence is ordered first so generation labels and evidence
  // checks prioritise it when both kinds are relevant.
  const valid = hydrate(store, [...files, ...business]);
  const fileAboveThreshold = valid.filter(
    (candidate) => sourceTypeOf(candidate) === 'file' && candidate.score >= similarityThreshold
  );
  const businessAboveThreshold = valid.filter(
    (candidate) => sourceTypeOf(candidate) !== 'file' && candidate.score >= similarityThreshold
  );
  const aboveThreshold = valid.filter((candidate) => candidate.score >= similarityThreshold);

  return { candidates: valid, aboveThreshold, fileAboveThreshold, businessAboveThreshold };
}
