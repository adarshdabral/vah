import { z } from 'zod';
import { analyzeDocuments, clarificationForMultiDocument } from './analysis/multi-document.js';
import type { Config } from './config.js';
import { buildSources } from './context/builder.js';
import type { Embedder } from './embeddings/ollama-embedder.js';
import { extractEntities } from './entities/extractor.js';
import { evaluateEvidence } from './evidence/sufficiency.js';
import { classifyIntent } from './intent/classifier.js';
import { completeJson } from './llm/ollama-client.js';
import { stripInvalidCitationMarkers } from './response/clean.js';
import { generateAnswer, toSourceReferences } from './response/generator.js';
import { validateGrounding } from './response/grounding.js';
import { retrieve } from './retrieval/retriever.js';
import { summarizeDocument } from './summarization/map-reduce.js';
import type { DocumentStore } from './storage/database.js';
import type { ChatResult, EmitEvent, HistoryMessage } from './types.js';
import type { RetrievedChunk, VectorStore } from './vector/pinecone-client.js';
import { buildUnderstanding, normalizeMessage, selectHistory } from './understanding/context.js';

function findReferenceChunk(
  store: DocumentStore,
  documents: ReturnType<DocumentStore['listDocuments']>,
  referenceText: string
): RetrievedChunk | null {
  const normalize = (text: string): string => text
    .replace(/\[S\d+\]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

  const needle = normalize(referenceText);
  if (needle.length < 10) return null;

  for (const document of documents) {
    if (document.status !== 'indexed') continue;
    for (const chunk of store.getChunks(document.id)) {
      if (!normalize(chunk.text).includes(needle)) continue;
      return {
        id: chunk.chunkId,
        score: 1,
        metadata: {
          documentId: document.id,
          documentName: document.name,
          fileType: document.fileType,
          chunkId: chunk.chunkId,
          chunkIndex: chunk.chunkIndex,
          pageNumber: chunk.pageNumber ?? -1,
          checksum: document.checksum,
          embeddingModel: chunk.embeddingModel,
          excerpt: chunk.excerpt,
          fullText: chunk.text
        }
      };
    }
  }
  return null;
}

export type Orchestrator = {
  run(input: {
    message: string;
    history: HistoryMessage[];
    requestId: string;
    emit: EmitEvent;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
    datasetContext?: unknown;
  }): Promise<ChatResult>;
};

function abstain(
  intent: ChatResult['intent'],
  reason: NonNullable<ChatResult['reason']>,
  message: string
): ChatResult {
  return {
    answer: message,
    intent,
    abstained: true,
    reason,
    sources: [],
    validation: { evidenceSufficient: false, grounded: false, conflictDetected: false }
  };
}

const generalSchema = z.object({
  mode: z.enum(['general', 'use_tools']),
  reason: z.string().max(200).default(''),
});

async function maybeGeneralAnswer(
  config: Config,
  question: string,
  history: HistoryMessage[],
  _ctx: { hasDataset: boolean; hasDocuments: boolean },
  emit: EmitEvent,
  fetchImpl: typeof fetch
): Promise<ChatResult | null> {
  const q = question.toLowerCase();
  const toolCue = /\b(revenue|profit|margin|sales|forecast|predict|projection|order|orders|customer|customers|discount|cost|costs|trend|trends|compare|comparison|top|bottom|category|region|channel|month|quarter|year|kpi|aov|product|products|dataset|csv|excel|inventory|growth|declin|anomal|risk|what-if|scenario|uploaded|document|pdf|policy|contract|refund|cite|source|file)\b/.test(q);
  if (toolCue) return null;

  try {
    const gate = await completeJson(config, generalSchema, [
      { role: 'system', content: 'Decide if the user question can be answered as general conversation/knowledge without querying business datasets or uploaded documents. Return JSON: {"mode":"general"|"use_tools","reason":"..."}. Use general for greetings, jokes, explanations, brainstorming, general knowledge, coding help, writing help. Use use_tools for questions needing company/dataset/document facts, calculations, forecasts, or citations.' },
      { role: 'user', content: question }
    ], fetchImpl);
    if (gate.mode !== 'general') return null;
  } catch {
    // if uncertain and no tool cues, answer generally
  }

  emit({ type: 'status', stage: 'llm', message: 'Answering with Ollama general knowledge', details: { model: config.OLLAMA_CHAT_MODEL } });
  const messages: { role: 'system' | 'user' | 'assistant'; content: string }[] = [
    { role: 'system', content: 'You are CommercePilot AI, a helpful, clear, conversational assistant. Answer naturally and directly. If the user asks for current/private/unavailable information, say so clearly. Do not invent dataset facts, citations, or business numbers. If a question could benefit from the active dataset/documents, mention that you can analyze them if asked. Use Markdown formatting when helpful.' },
    ...history.slice(-8).map((m) => ({ role: m.role, content: m.content })),
    { role: 'user', content: question }
  ];
  const answer = await (await import('./llm/ollama-client.js')).streamText(config, messages, emit, undefined, fetchImpl);
  return {
    answer: answer.trim(),
    intent: 'GENERAL_CONVERSATION',
    abstained: false,
    sources: [],
    validation: { evidenceSufficient: false, grounded: false, conflictDetected: false }
  };
}

const routeSchema = z.object({
  route: z.enum(['analytics', 'documents', 'hybrid', 'clarify']),
  reason: z.string().max(300),
  needsDocuments: z.boolean().optional().default(false),
  needsAnalytics: z.boolean().optional().default(false),
});

async function chooseRoute(
  config: Config,
  question: string,
  ctx: { hasDataset: boolean; hasDocuments: boolean; analyticsIntent?: string },
  fetchImpl: typeof fetch
): Promise<{ route: 'analytics' | 'documents' | 'hybrid' | 'clarify'; reason: string }> {
  const q = question.toLowerCase();
  const docCue = /\b(document|pdf|policy|contract|file|uploaded|according to|cite|source|clause|resume|handbook|leave policy|refund|feedback|review|complaint)\b/.test(q);
  const analyticsCue = /\b(revenue|profit|margin|sales|forecast|predict|projection|order|orders|customer|customers|discount|cost|costs|trend|trends|compare|comparison|top|bottom|category|region|channel|month|quarter|year|kpi|aov|product|products|pricing|inventory|growth|declin|increase|decrease|risk|risks|anomal|what-if|scenario|underperform|hurt|losing|money)\b/.test(q);
  if (ctx.hasDataset && analyticsCue && !docCue) return { route: 'analytics', reason: 'dataset/analytics cues' };
  if (ctx.hasDocuments && docCue && !analyticsCue) return { route: 'documents', reason: 'document cues' };
  if (ctx.hasDataset && ctx.hasDocuments && docCue && analyticsCue) return { route: 'hybrid', reason: 'both document and analytics cues' };

  try {
    const r = await completeJson(config, routeSchema, [
      {
        role: 'system',
        content: [
          'Choose the best execution route for a user question. Return JSON only.',
          'Routes: analytics (active structured dataset/forecast/KPI), documents (indexed documents/RAG), hybrid (needs both), clarify (ambiguous).',
          'Do not answer the question.',
          `Context: hasDataset=${ctx.hasDataset} hasDocuments=${ctx.hasDocuments} analyticsIntent=${ctx.analyticsIntent ?? 'none'}`,
        ].join('\n')
      },
      { role: 'user', content: question }
    ], fetchImpl);
    if (r.route === 'analytics' && !ctx.hasDataset) return { route: ctx.hasDocuments ? 'documents' : 'clarify', reason: 'analytics unavailable' };
    if (r.route === 'documents' && !ctx.hasDocuments) return { route: ctx.hasDataset ? 'analytics' : 'clarify', reason: 'documents unavailable' };
    if (r.route === 'hybrid' && !(ctx.hasDataset && ctx.hasDocuments)) return { route: ctx.hasDataset ? 'analytics' : ctx.hasDocuments ? 'documents' : 'clarify', reason: 'hybrid unavailable' };
    return { route: r.route, reason: r.reason || 'model' };
  } catch {
    if (ctx.hasDataset && analyticsCue) return { route: 'analytics', reason: 'fallback analytics cues' };
    if (ctx.hasDocuments) return { route: 'documents', reason: 'fallback documents' };
    return { route: 'clarify', reason: 'fallback clarify' };
  }
}

export function createOrchestrator(
  config: Config,
  store: DocumentStore,
  vectorStore: VectorStore,
  embedder: Embedder
): Orchestrator {
  return {
    async run({ message, history, requestId, emit, signal, fetchImpl = fetch, datasetContext }): Promise<ChatResult> {
      emit({ type: 'start', requestId });

      const normalized = normalizeMessage(message);
      if (!normalized) {
        return abstain('AMBIGUOUS', 'AMBIGUOUS', 'Please enter a question or request.');
      }

      const diagnosticsBase = {
        models: { chat: config.OLLAMA_CHAT_MODEL, embedding: config.OLLAMA_EMBEDDING_MODEL },
        tools: [] as string[],
        errors: [] as string[],
      };

      const hasDataset = Boolean(datasetContext && typeof datasetContext === 'object' && (datasetContext as any).dataset?.id);
      const analyticsResult = datasetContext && typeof datasetContext === 'object' ? (datasetContext as any).analyticsResult : null;
      const hasDocuments = store.listDocuments().some((d) => d.status === 'indexed');
      const routeDecision = await chooseRoute(config, normalized, { hasDataset, hasDocuments, analyticsIntent: analyticsResult?.intent }, fetchImpl);
      emit({ type: 'status', stage: 'route', message: `Route: ${routeDecision.route}`, details: { ...routeDecision, analyticsHandled: Boolean(analyticsResult?.handled) } });

      // Deterministic analytics override: if analytics engine computed an answer, prefer it unless query is explicitly document-focused.
      const docFocus = /\b(document|pdf|policy|contract|uploaded file|according to the document|cite|clause|resume|handbook|refund policy|in the file)\b/i.test(normalized);
      if (analyticsResult && analyticsResult.handled === true && (!docFocus || routeDecision.route === 'analytics' || routeDecision.route === 'hybrid')) {
        diagnosticsBase.tools.push('analytics.chat.query');
        if (analyticsResult.intent === 'ANALYTICS_FORECAST') diagnosticsBase.tools.push('analytics.forecast');
        emit({ type: 'status', stage: 'analytics', message: 'Using computed dataset analytics', details: { intent: analyticsResult.intent, tool: 'analytics.chat.query', route: routeDecision.route } });
        const answer = String(analyticsResult.answer ?? '');
        if (answer) emit({ type: 'token', content: answer });
        const sources = Array.isArray(analyticsResult.sources) ? analyticsResult.sources : [];
        if (sources.length) emit({ type: 'sources', sources });
        return {
          answer,
          intent: (analyticsResult.intent as any) || 'QUESTION_ANSWERING',
          abstained: Boolean(analyticsResult.abstained),
          ...(analyticsResult.reason ? { reason: analyticsResult.reason } : {}),
          sources,
          validation: analyticsResult.validation || { evidenceSufficient: !analyticsResult.abstained, grounded: true, conflictDetected: false },
          diagnostics: { ...diagnosticsBase, route: routeDecision.route === 'hybrid' ? 'hybrid-analytics' : 'analytics', analytics: { handled: true, intent: analyticsResult.intent } }
        };
      }

      const selectedHistory = selectHistory(history);
      const documents = store.listDocuments();
      const indexed = documents.filter((document) => document.status === 'indexed');
      const entities = extractEntities(normalized, selectedHistory, documents);
      const understanding = buildUnderstanding(normalized, selectedHistory, entities, indexed);
      const classification = await classifyIntent(config, understanding, documents, fetchImpl);

      emit({ type: 'status', stage: 'intent', message: classification.intent, details: { reason: classification.reason } });

      // General-purpose conversational mode (Ollama). Use when no dataset/doc tools are needed.
      const general = await maybeGeneralAnswer(config, normalized, selectedHistory, { hasDataset, hasDocuments: indexed.length > 0 }, emit, fetchImpl);
      if (general) {
        return { ...general, diagnostics: { ...diagnosticsBase, route: 'general-llm', tools: ['ollama.chat'] } };
      }

      if (classification.intent === 'AMBIGUOUS' || classification.needsClarification) {
        const answer = 'Could you clarify what you would like to know or which document you mean?';
        emit({ type: 'token', content: answer });
        return { ...abstain('AMBIGUOUS', 'AMBIGUOUS', answer), diagnostics: { ...diagnosticsBase, route: 'clarify' } };
      }

      if (indexed.length === 0) {
        const hasDataset = Boolean(datasetContext && typeof datasetContext === 'object' && (datasetContext as any).dataset?.id);
        if (hasDataset) {
          const msg = 'I could not compute that from the active dataset. Ask for a supported dataset metric, breakdown, trend, forecast, or comparison. If you meant an uploaded document, add and index documents first.';
          const result = abstain(classification.intent, 'INSUFFICIENT_EVIDENCE', msg);
          emit({ type: 'token', content: result.answer });
          return { ...result, diagnostics: { ...diagnosticsBase, route: 'analytics-missing' } };
        }
        const result = abstain(
          classification.intent,
          'NO_DOCUMENTS',
          'No documents have been indexed yet. Add documents and run ingestion first.'
        );
        emit({ type: 'token', content: result.answer });
        return { ...result, diagnostics: { ...diagnosticsBase, route: 'no-documents' } };
      }

      if (classification.intent === 'DOCUMENT_SUMMARIZATION') {
        const documentId = entities.documentIds[0]
          ?? (indexed.length === 1 ? indexed[0].id : null);
        if (!documentId) {
          const answer = 'Which document should I summarize?';
          emit({ type: 'token', content: answer });
          return { ...abstain('AMBIGUOUS', 'AMBIGUOUS', answer), diagnostics: { ...diagnosticsBase, route: 'clarify-summary' } };
        }
        diagnosticsBase.tools.push('documents.summarize');
        const res = await summarizeDocument(config, store, vectorStore, documentId, emit, signal, fetchImpl);
        return { ...res, diagnostics: { ...diagnosticsBase, route: 'summarize' } };
      }

      if (classification.intent === 'MULTI_DOCUMENT_ANALYSIS') {
        const analysisQuery = entities.referenceText
          ? `${entities.referenceText} ${normalized}`
          : normalized;
        diagnosticsBase.tools.push('documents.analyze');
        const res = await analyzeDocuments(
          config,
          store,
          vectorStore,
          embedder,
          analysisQuery,
          entities.documentIds,
          selectedHistory,
          entities.referenceText,
          emit,
          signal,
          fetchImpl
        );
        return { ...res, diagnostics: { ...diagnosticsBase, route: 'analysis' } };
      }

      const retrievalQuery = entities.referenceText
        ? `${entities.referenceText} ${normalized}`
        : normalized;
      diagnosticsBase.tools.push('pinecone.retrieve');
      const retrieval = await retrieve(
        config,
        embedder,
        vectorStore,
        store,
        retrievalQuery,
        entities.documentIds
      );
      const { aboveThreshold } = retrieval;
      emit({ type: 'status', stage: 'retrieval', message: `Retrieved ${retrieval.candidates.length} candidate(s), ${aboveThreshold.length} above threshold`, details: { candidates: retrieval.candidates.length, aboveThreshold: aboveThreshold.length, index: config.PINECONE_INDEX_NAME, embeddingModel: config.OLLAMA_EMBEDDING_MODEL } });
      const referenceChunk = entities.referenceText
        ? findReferenceChunk(store, documents, entities.referenceText)
        : null;
      const evidenceCandidates = referenceChunk && !aboveThreshold.some((candidate) => candidate.id === referenceChunk.id)
        ? [referenceChunk, ...aboveThreshold]
        : aboveThreshold;
      const sufficiency = evaluateEvidence(retrievalQuery, evidenceCandidates, config.SIMILARITY_THRESHOLD);
      emit({
        type: 'status',
        stage: 'evidence',
        message: `Evidence ${sufficiency.sufficient ? 'accepted' : 'rejected'}: ${sufficiency.reason}`
      });

      if (!sufficiency.sufficient) {
        const answer = 'The available documents do not contain enough information to answer this question reliably.';
        emit({ type: 'token', content: answer });
        return {
          ...abstain(classification.intent, 'INSUFFICIENT_EVIDENCE', answer),
          validation: {
            evidenceSufficient: false,
            grounded: false,
            conflictDetected: false
          },
          diagnostics: { ...diagnosticsBase, route: 'rag-insufficient', retrieval: { candidates: retrieval.candidates.length, aboveThreshold: aboveThreshold.length, index: config.PINECONE_INDEX_NAME, embeddingModel: config.OLLAMA_EMBEDDING_MODEL } }
        };
      }

      const { sources, labelled } = buildSources(evidenceCandidates);
      const generationQuestion = entities.referenceText
        ? `Explain this previously discussed item using only the sources: ${entities.referenceText.replace(/\[S\d+\]/g, '').trim()}`
        : normalized;
      const answer = await generateAnswer(
        config,
        generationQuestion,
        labelled,
        entities.referenceText,
        emit,
        signal,
        fetchImpl
      );

      const cleanedAnswer = stripInvalidCitationMarkers(answer);
      if (/^\s*INSUFFICIENT EVIDENCE/i.test(cleanedAnswer)) {
        return {
          ...abstain(classification.intent, 'INSUFFICIENT_EVIDENCE', cleanedAnswer),
          sources: toSourceReferences(labelled, sources),
          diagnostics: { ...diagnosticsBase, route: 'rag-insufficient-generated', retrieval: { candidates: retrieval.candidates.length, aboveThreshold: aboveThreshold.length, index: config.PINECONE_INDEX_NAME, embeddingModel: config.OLLAMA_EMBEDDING_MODEL } }
        };
      }

      const grounding = await validateGrounding(config, cleanedAnswer, sources, fetchImpl);
      const references = toSourceReferences(labelled, sources);
      emit({ type: 'sources', sources: references });

      return {
        answer: cleanedAnswer,
        intent: classification.intent,
        abstained: !grounding.grounded,
        ...(grounding.grounded ? {} : { reason: 'FAILED_GROUNDING' as const }),
        sources: references,
        validation: {
          evidenceSufficient: sufficiency.sufficient,
          grounded: grounding.grounded,
          conflictDetected: /conflict|contradict/i.test(cleanedAnswer)
        },
        diagnostics: { ...diagnosticsBase, route: 'rag', retrieval: { candidates: retrieval.candidates.length, aboveThreshold: aboveThreshold.length, index: config.PINECONE_INDEX_NAME, embeddingModel: config.OLLAMA_EMBEDDING_MODEL } }
      };
    }
  };
}

export function multiDocumentClarification(): string {
  return clarificationForMultiDocument();
}
