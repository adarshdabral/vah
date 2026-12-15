import { analyzeDocuments, capabilityResponse, clarificationForMultiDocument } from './analysis/multi-document.js';
import { planAnalyticsQuestion } from './analytics/planner.js';
import { generateAnalyticsAnswer } from './analytics/response.js';
import type { Config } from './config.js';
import { buildSources } from './context/builder.js';
import type { Embedder } from './embeddings/ollama-embedder.js';
import { extractEntities } from './entities/extractor.js';
import { evaluateEvidence } from './evidence/sufficiency.js';
import { classifyIntent } from './intent/classifier.js';
import { stripInvalidCitationMarkers } from './response/clean.js';
import { generateAnswer, toSourceReferences } from './response/generator.js';
import { validateGrounding } from './response/grounding.js';
import { retrieveBusinessAware } from './retrieval/retriever.js';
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

export function createOrchestrator(
  config: Config,
  store: DocumentStore,
  vectorStore: VectorStore,
  embedder: Embedder
): Orchestrator {
  return {
    async run({ message, history, requestId, emit, signal, fetchImpl = fetch }): Promise<ChatResult> {
      emit({ type: 'start', requestId });

      const normalized = normalizeMessage(message);
      if (!normalized) {
        return abstain('AMBIGUOUS', 'AMBIGUOUS', 'Please enter a question or request.');
      }
      const settings = store.getSettings();

      const selectedHistory = selectHistory(history);
      // Uploaded files and virtual business knowledge share storage but have
      // different capabilities: only real files may be summarised/compared.
      const fileDocuments = store.listFileDocuments();
      const indexedFiles = fileDocuments.filter((document) => document.status === 'indexed');
      const businessIndexed = store.listDocuments()
        .filter((document) => document.sourceType !== 'file' && document.status === 'indexed');
      const knowledgeAvailable = indexedFiles.length > 0 || businessIndexed.length > 0;
      const entities = extractEntities(normalized, selectedHistory, fileDocuments);
      const understanding = buildUnderstanding(normalized, selectedHistory, entities, indexedFiles);
      const classification = await classifyIntent(
        config,
        understanding,
        [...fileDocuments, ...businessIndexed],
        fetchImpl
      );

      emit({ type: 'status', stage: 'intent', message: classification.intent });

      if (classification.intent === 'OUT_OF_SCOPE' || (classification.intent === 'GENERAL_CONVERSATION' && classification.factual)) {
        const result = abstain(
          'OUT_OF_SCOPE',
          'OUT_OF_SCOPE',
          'This request is outside my knowledgebase. I can only answer using the indexed documents.'
        );
        emit({ type: 'token', content: result.answer });
        return result;
      }

      if (classification.intent === 'GENERAL_CONVERSATION') {
        const answer = await capabilityResponse(config, emit, fetchImpl);
        return {
          answer,
          intent: 'GENERAL_CONVERSATION',
          abstained: false,
          sources: [],
          validation: { evidenceSufficient: false, grounded: false, conflictDetected: false }
        };
      }

      if (classification.intent === 'AMBIGUOUS' || classification.needsClarification) {
        const answer = 'Could you clarify what you would like to know or which document you mean?';
        emit({ type: 'token', content: answer });
        return abstain('AMBIGUOUS', 'AMBIGUOUS', answer);
      }

      if (!knowledgeAvailable) {
        const result = abstain(
          classification.intent,
          'NO_DOCUMENTS',
          'No documents or business knowledge have been indexed yet. Add documents and run ingestion first.'
        );
        emit({ type: 'token', content: result.answer });
        return result;
      }

      // Analytical questions are answered from deterministic dataset rows, not
      // from retrieved text chunks. Summarisation and multi-document analysis
      // keep their dedicated paths.
      if (classification.intent !== 'DOCUMENT_SUMMARIZATION' && classification.intent !== 'MULTI_DOCUMENT_ANALYSIS') {
        const analyticsPlan = await planAnalyticsQuestion(normalized, store, config, fetchImpl);
        if (analyticsPlan) {
          emit({
            type: 'status',
            stage: 'analytics',
            message: `Computed ${analyticsPlan.results.length} verified result set(s) via ${analyticsPlan.source} planner`
          });
          try {
            const generated = await generateAnalyticsAnswer(
              config,
              normalized,
              analyticsPlan,
              emit,
              signal,
              fetchImpl,
              { temperature: settings.temperature, topP: settings.topP, numPredict: settings.numPredict }
            );
            const cleanedAnswer = stripInvalidCitationMarkers(generated.answer);
            if (/^\s*INSUFFICIENT EVIDENCE/i.test(cleanedAnswer)) {
              return {
                ...abstain('QUESTION_ANSWERING', 'INSUFFICIENT_EVIDENCE', cleanedAnswer),
                sources: generated.sources
              };
            }
            const grounding = await validateGrounding(config, cleanedAnswer, generated.sourceMap, fetchImpl);
            emit({ type: 'sources', sources: generated.sources });
            return {
              answer: cleanedAnswer,
              intent: 'QUESTION_ANSWERING',
              abstained: !grounding.grounded,
              ...(grounding.grounded ? {} : { reason: 'FAILED_GROUNDING' as const }),
              sources: generated.sources,
              validation: {
                evidenceSufficient: true,
                grounded: grounding.grounded,
                conflictDetected: false
              }
            };
          } catch {
            // If analytics answering fails, continue with the normal RAG path
            // rather than returning a hard error.
            emit({ type: 'status', stage: 'analytics', message: 'Analytics explanation failed; falling back to document retrieval' });
          }
        }
      }

      if (classification.intent === 'DOCUMENT_SUMMARIZATION') {
        if (indexedFiles.length === 0) {
          const result = abstain(
            classification.intent,
            'NO_DOCUMENTS',
            'No uploaded documents have been indexed yet. Document summarisation only applies to uploaded files.'
          );
          emit({ type: 'token', content: result.answer });
          return result;
        }
        const documentId = entities.documentIds[0]
          ?? (indexedFiles.length === 1 ? indexedFiles[0].id : null);
        if (!documentId) {
          const answer = 'Which document should I summarize?';
          emit({ type: 'token', content: answer });
          return abstain('AMBIGUOUS', 'AMBIGUOUS', answer);
        }
        return summarizeDocument(config, store, vectorStore, documentId, emit, signal, fetchImpl);
      }

      if (classification.intent === 'MULTI_DOCUMENT_ANALYSIS') {
        const analysisQuery = entities.referenceText
          ? `${entities.referenceText} ${normalized}`
          : normalized;
        return analyzeDocuments(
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
      }

      const retrievalQuery = entities.referenceText
        ? `${entities.referenceText} ${normalized}`
        : normalized;
      const scopedDocIds = entities.documentIds.length > 0
        ? entities.documentIds
        : (indexedFiles.length === 1 ? [indexedFiles[0].id] : []);
      let { aboveThreshold } = await retrieveBusinessAware(
        config,
        embedder,
        vectorStore,
        store,
        retrievalQuery,
        scopedDocIds,
        settings.retrievalTopK,
        settings.similarityThreshold
      );
      // Safe fallback: if a doc-scope guess missed but evidence exists globally, try unscoped.
      if (aboveThreshold.length === 0 && scopedDocIds.length > 0 && entities.documentIds.length > 0) {
        ({ aboveThreshold } = await retrieveBusinessAware(
          config,
          embedder,
          vectorStore,
          store,
          retrievalQuery,
          [],
          settings.retrievalTopK,
          settings.similarityThreshold
        ));
      }
      const referenceChunk = entities.referenceText
        ? findReferenceChunk(store, fileDocuments, entities.referenceText)
        : null;
      const evidenceCandidates = referenceChunk && !aboveThreshold.some((candidate) => candidate.id === referenceChunk.id)
        ? [referenceChunk, ...aboveThreshold]
        : aboveThreshold;
      const sufficiency = evaluateEvidence(retrievalQuery, evidenceCandidates, settings.similarityThreshold);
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
          }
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
        fetchImpl,
        { temperature: settings.temperature, topP: settings.topP, numPredict: settings.numPredict }
      );

      const cleanedAnswer = stripInvalidCitationMarkers(answer);
      if (/^\s*INSUFFICIENT EVIDENCE/i.test(cleanedAnswer)) {
        return {
          ...abstain(classification.intent, 'INSUFFICIENT_EVIDENCE', cleanedAnswer),
          sources: toSourceReferences(labelled, sources)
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
        }
      };
    }
  };
}

export function multiDocumentClarification(): string {
  return clarificationForMultiDocument();
}
