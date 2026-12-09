export const INTENTS = [
  'QUESTION_ANSWERING',
  'DOCUMENT_SUMMARIZATION',
  'DOCUMENT_RETRIEVAL',
  'MULTI_DOCUMENT_ANALYSIS',
  'GENERAL_CONVERSATION',
  'OUT_OF_SCOPE',
  'AMBIGUOUS'
] as const;

export type Intent = (typeof INTENTS)[number];

export type HistoryMessage = {
  role: 'user' | 'assistant';
  content: string;
};

export type SourceReference = {
  documentId: string;
  documentName: string;
  pageNumber: number | null;
  chunkId: string;
  excerpt: string;
  score: number;
};

export type AbstentionReason =
  | 'INSUFFICIENT_EVIDENCE'
  | 'FAILED_GROUNDING'
  | 'OUT_OF_SCOPE'
  | 'AMBIGUOUS'
  | 'CONFLICTING_EVIDENCE'
  | 'NO_DOCUMENTS';

export type ChatResult = {
  answer: string;
  intent: Intent;
  abstained: boolean;
  reason?: AbstentionReason;
  sources: SourceReference[];
  validation: {
    evidenceSufficient: boolean;
    grounded: boolean;
    conflictDetected: boolean;
  };
  diagnostics?: {
    route?: string;
    tools?: string[];
    retrieval?: { candidates: number; aboveThreshold: number; index?: string; namespace?: string; embeddingModel?: string };
    analytics?: { handled: boolean; intent?: string };
    models?: { chat?: string; embedding?: string };
    errors?: string[];
  };
};

export type ChatEvent =
  | { type: 'start'; requestId: string }
  | { type: 'status'; stage: string; message: string; details?: unknown }
  | { type: 'token'; content: string }
  | { type: 'sources'; sources: SourceReference[] }
  | { type: 'complete'; data: ChatResult }
  | { type: 'error'; error: { code: string; message: string } };

export type EmitEvent = (event: ChatEvent) => void;
