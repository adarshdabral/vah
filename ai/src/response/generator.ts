import type { Config } from '../config.js';
import { buildGenerationMessages, sourceKind, type SourceMap } from '../context/builder.js';
import { streamText, type GenerationOptions } from '../llm/ollama-client.js';
import type { RetrievedChunk } from '../vector/pinecone-client.js';
import type { EmitEvent, SourceReference } from '../types.js';

export function toSourceReferences(labelled: RetrievedChunk[], sources: SourceMap): SourceReference[] {
  return labelled
    .filter((chunk) => Object.values(sources).some((source) => source.id === chunk.id))
    .map((chunk) => ({
      documentId: chunk.metadata.documentId,
      documentName: chunk.metadata.documentName,
      pageNumber: chunk.metadata.pageNumber === -1 ? null : chunk.metadata.pageNumber,
      chunkId: chunk.metadata.chunkId,
      excerpt: chunk.metadata.excerpt,
      score: chunk.score,
      sourceType: sourceKind(chunk)
    }));
}

export async function generateAnswer(
  config: Config,
  question: string,
  labelled: RetrievedChunk[],
  referenceText: string | null,
  emit: EmitEvent,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
  options: GenerationOptions = {}
): Promise<string> {
  return streamText(
    config,
    buildGenerationMessages(question, labelled, referenceText),
    emit,
    signal,
    fetchImpl,
    options
  );
}
