import type { Config } from '../config.js';
import { buildSources } from '../context/builder.js';
import type { Embedder } from '../embeddings/ollama-embedder.js';
import { streamText } from '../llm/ollama-client.js';
import { stripInvalidCitationMarkers } from '../response/clean.js';
import { generateAnswer, toSourceReferences } from '../response/generator.js';
import { validateGrounding } from '../response/grounding.js';
import { retrieve } from '../retrieval/retriever.js';
import type { DocumentStore } from '../storage/database.js';
import type { VectorStore } from '../vector/pinecone-client.js';
import type { ChatResult, EmitEvent, HistoryMessage } from '../types.js';

export async function analyzeDocuments(
  config: Config,
  store: DocumentStore,
  vectorStore: VectorStore,
  embedder: Embedder,
  question: string,
  documentIds: string[],
  history: HistoryMessage[],
  referenceText: string | null,
  emit: EmitEvent,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch
): Promise<ChatResult> {
  const targets = documentIds.length >= 2
    ? documentIds
    : store.listFileDocuments().filter((document) => document.status === 'indexed').slice(0, 3).map((document) => document.id);

  if (targets.length < 2) {
    return {
      answer: 'Please specify at least two documents to compare.',
      intent: 'MULTI_DOCUMENT_ANALYSIS',
      abstained: true,
      reason: 'AMBIGUOUS',
      sources: [],
      validation: { evidenceSufficient: false, grounded: false, conflictDetected: false }
    };
  }

  const retrieved: Awaited<ReturnType<typeof retrieve>>['aboveThreshold'] = [];
  for (const documentId of targets) {
    const result = await retrieve(config, embedder, vectorStore, store, question, [documentId], 4);
    retrieved.push(...result.aboveThreshold);
  }

  if (retrieved.length === 0) {
    return {
      answer: 'The available documents do not contain enough evidence for this comparison.',
      intent: 'MULTI_DOCUMENT_ANALYSIS',
      abstained: true,
      reason: 'INSUFFICIENT_EVIDENCE',
      sources: [],
      validation: { evidenceSufficient: false, grounded: false, conflictDetected: false }
    };
  }

  const { sources, labelled } = buildSources(retrieved.slice(0, 8));
  emit({ type: 'status', stage: 'analysis', message: `Comparing ${targets.length} documents` });

  const answer = await generateAnswer(
    config,
    `Compare and analyze the documents in relation to this request: ${question}. Explicitly identify any conflicts.`,
    labelled,
    referenceText,
    emit,
    signal,
    fetchImpl
  );
  void history;

  const cleanedAnswer = stripInvalidCitationMarkers(answer);
  const isAbstention = /INSUFFICIENT EVIDENCE/i.test(cleanedAnswer);
  const grounding = isAbstention
    ? { grounded: false, reason: 'model reported insufficient evidence' }
    : await validateGrounding(config, cleanedAnswer, sources, fetchImpl);
  const references = toSourceReferences(labelled, sources);

  emit({ type: 'sources', sources: references });

  return {
    answer: cleanedAnswer,
    intent: 'MULTI_DOCUMENT_ANALYSIS',
    abstained: isAbstention || !grounding.grounded,
    ...(isAbstention || !grounding.grounded ? { reason: 'FAILED_GROUNDING' as const } : {}),
    sources: references,
    validation: { evidenceSufficient: true, grounded: grounding.grounded, conflictDetected: /conflict|contradict/i.test(cleanedAnswer) }
  };
}

export function clarificationForMultiDocument(): string {
  return 'Which two or more documents should I compare?';
}

export async function capabilityResponse(
  config: Config,
  emit: EmitEvent,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  return streamText(config, [
    {
      role: 'system',
      content: 'You are a document-only assistant. Give a short, friendly capability statement. Do not make factual claims about the world.'
    },
    { role: 'user', content: 'Tell the user what you can do.' }
  ], emit, undefined, fetchImpl);
}
