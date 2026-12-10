import type { Config } from '../config.js';
import type { Embedder } from '../embeddings/ollama-embedder.js';
import type { DocumentStore } from '../storage/database.js';
import type { RetrievedChunk, VectorStore } from '../vector/pinecone-client.js';

export type RetrievalResult = {
  candidates: RetrievedChunk[];
  aboveThreshold: RetrievedChunk[];
};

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

  const seen = new Set<string>();
  const candidates = allResults
    .filter((candidate) => {
      if (seen.has(candidate.id)) return false;
      seen.add(candidate.id);
      return true;
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  const localChunks = new Map(
    store.getChunksByIds(candidates.map((candidate) => candidate.id)).map((chunk) => [chunk.chunkId, chunk])
  );
  const valid: RetrievedChunk[] = [];
  for (const candidate of candidates) {
    const local = localChunks.get(candidate.id);
    if (!local) continue;
    valid.push({ ...candidate, metadata: { ...candidate.metadata, fullText: local.text } });
  }
  const aboveThreshold = valid.filter((candidate) => candidate.score >= similarityThreshold);

  return { candidates: valid, aboveThreshold };
}
