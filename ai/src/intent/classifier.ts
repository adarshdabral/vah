import type { Config } from '../config.js';
import { completeJson } from '../llm/ollama-client.js';
import type { DocumentRecord } from '../storage/database.js';
import type { Classification } from './registry.js';
import { intentDescriptions, intentSchema } from './registry.js';

function deterministicClassification(message: string, hasDocuments: boolean): Classification {
  const text = message.toLowerCase();

  if (/^(hi|hello|hey|thanks|thank you|good morning|good evening)[.! ]*$/.test(text)) {
    return { intent: 'GENERAL_CONVERSATION', factual: false, needsClarification: false, reason: 'greeting' };
  }
  if (/summari[sz]e|overview of|whole document|entire document/.test(text)) {
    return { intent: 'DOCUMENT_SUMMARIZATION', factual: true, needsClarification: false, reason: 'summary keywords' };
  }
  if (/compar(e|ison)|differen(ce|ces)|contradict|versus|\bvs\b/.test(text)) {
    return { intent: 'MULTI_DOCUMENT_ANALYSIS', factual: true, needsClarification: false, reason: 'comparison keywords' };
  }
  if (/\b(quote|show|extract|find the text|exact text|what does it say)\b/.test(text)) {
    return { intent: 'DOCUMENT_RETRIEVAL', factual: true, needsClarification: false, reason: 'retrieval keywords' };
  }
  if (text.length < 4 || /^(what|why|how|tell me more)\??$/.test(text)) {
    return { intent: 'AMBIGUOUS', factual: false, needsClarification: true, reason: 'too vague' };
  }
  if (!hasDocuments) {
    return { intent: 'OUT_OF_SCOPE', factual: true, needsClarification: false, reason: 'no indexed documents' };
  }
  return { intent: 'QUESTION_ANSWERING', factual: true, needsClarification: false, reason: 'default question' };
}

export async function classifyIntent(
  config: Config,
  understanding: string,
  documents: DocumentRecord[],
  fetchImpl: typeof fetch = fetch
): Promise<Classification> {
  const definitions = Object.entries(intentDescriptions)
    .map(([name, description]) => `- ${name}: ${description}`)
    .join('\n');
  const indexedDocs = documents
    .filter((document) => document.status === 'indexed')
    .map((document) => `- ${document.name} (${document.fileType})`)
    .join('\n');

  try {
    const result = await completeJson(config, intentSchema, [
      {
        role: 'system',
        content: [
          'You classify user requests for a knowledge assistant that answers from uploaded documents, a business profile, and validated business memories.',
          'Return JSON only with keys: intent, factual, needsClarification, reason.',
          'factual is true when the message makes or requests a factual claim.',
          'Do not answer the request; only classify it.',
          'Use the indexed document list as context. If a question could plausibly be answered from an indexed document (even if phrased generally), prefer QUESTION_ANSWERING/DOCUMENT_RETRIEVAL over OUT_OF_SCOPE.',
          'Use OUT_OF_SCOPE only when the request is clearly unrelated to the indexed documents or asks for general/world knowledge not contained in them.',
          `Allowed intents:\n${definitions}`,
          `Indexed documents:\n${indexedDocs || '- (none)'}`
        ].join('\n')
      },
      { role: 'user', content: understanding }
    ], fetchImpl);

    return result;
  } catch {
    const line = understanding.split('\n')[0] ?? '';
    return deterministicClassification(line, documents.some((document) => document.status === 'indexed'));
  }
}
