import { z } from 'zod';
import { INTENTS, type Intent } from '../types.js';

export const intentSchema = z.object({
  intent: z.enum(INTENTS),
  factual: z.boolean(),
  needsClarification: z.boolean(),
  reason: z.string().max(300)
});

export type Classification = z.infer<typeof intentSchema> & { intent: Intent };

export const intentDescriptions: Record<Intent, string> = {
  QUESTION_ANSWERING: 'A question that should be answered from the indexed documents.',
  DOCUMENT_SUMMARIZATION: 'A request to summarize a complete document.',
  DOCUMENT_RETRIEVAL: 'A request to show, find, quote, or extract specific document text.',
  MULTI_DOCUMENT_ANALYSIS: 'A comparison, contrast, or combined analysis of multiple documents.',
  GENERAL_CONVERSATION: 'Greetings, thanks, acknowledgements, or capability questions with no factual claim.',
  OUT_OF_SCOPE: 'A factual request that is clearly unrelated to the available knowledgebase.',
  AMBIGUOUS: 'A request too vague or underspecified to act on without clarification.'
};
