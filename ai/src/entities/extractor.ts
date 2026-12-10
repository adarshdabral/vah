import type { DocumentRecord } from '../storage/database.js';
import type { HistoryMessage } from '../types.js';

export type ExtractedEntities = {
  documentIds: string[];
  ordinalIndex: number | null;
  referenceText: string | null;
};

const ordinals: Record<string, number> = {
  first: 0,
  second: 1,
  third: 2,
  fourth: 3,
  fifth: 4
};

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[_\-./]+/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(text: string): string[] {
  return normalize(text).split(' ').filter((token) => token.length > 1);
}

function scoreDocumentMatch(message: string, document: DocumentRecord): number {
  const lowered = message.toLowerCase();
  const name = document.name.toLowerCase();
  const stem = name.replace(/\.[^.]+$/, '');
  const normalizedMessage = normalize(message);
  const normalizedStem = normalize(stem);
  const normalizedName = normalize(name);

  if (!normalizedStem) return 0;
  if (lowered.includes(name) || lowered.includes(stem)) return 100;
  if (normalizedMessage.includes(normalizedStem) || normalizedMessage.includes(normalizedName)) return 90;

  const stemTokens = tokenize(stem).filter((token) => !['pdf', 'docx', 'xlsx', 'txt', 'md', 'file', 'document', 'spreadsheet', 'sheet'].includes(token));
  if (stemTokens.length === 0) return 0;
  const messageTokens = new Set(tokenize(message));
  const hits = stemTokens.filter((token) => messageTokens.has(token));
  if (hits.length === 0) return 0;

  const ratio = hits.length / stemTokens.length;
  let score = ratio * 70 + hits.length * 5;

  // Prefer stronger matches when the user mentions a distinctive token (e.g. "ecommerce", "resume").
  if (hits.some((token) => token.length >= 5)) score += 10;
  // If there is only one indexed doc and message is asking about "the file/document/spreadsheet", give a small nudge.
  return score;
}

function listItemsFromLastAssistant(history: HistoryMessage[]): string[] {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    if (history[index].role !== 'assistant') continue;
    const matches = history[index].content.match(/(?:^|\n)\s*(?:\d+[.)]|[-*])\s+(.+)/g) ?? [];
    return matches.map((item) => item.replace(/^\s*(?:\d+[.)]|[-*])\s+/, '').trim());
  }
  return [];
}

export function extractEntities(
  message: string,
  history: HistoryMessage[],
  documents: DocumentRecord[]
): ExtractedEntities {
  const lowered = message.toLowerCase();
  const indexed = documents.filter((document) => document.status === 'indexed');

  const scored = indexed
    .map((document) => ({ id: document.id, score: scoreDocumentMatch(message, document) }))
    .filter((entry) => entry.score >= 25)
    .sort((a, b) => b.score - a.score);

  let documentIds = scored.filter((entry) => entry.score >= 40 || (scored[0] && entry.score >= scored[0].score - 10)).map((entry) => entry.id);

  // If user says "this file/document/spreadsheet" and only one indexed doc exists, target it.
  if (documentIds.length === 0 && indexed.length === 1 && /\b(this|the|that)\b.*\b(file|document|doc|pdf|sheet|spreadsheet|xlsx|report)\b|\b(file|document|doc|pdf|sheet|spreadsheet|xlsx|report)\b/.test(lowered)) {
    documentIds = [indexed[0].id];
  }

  const ordinalMatch = lowered.match(/\b(first|second|third|fourth|fifth)\b/);
  const ordinalIndex = ordinalMatch ? ordinals[ordinalMatch[1]] : null;
  const items = ordinalIndex === null ? [] : listItemsFromLastAssistant(history);
  const referenceText = ordinalIndex !== null ? items[ordinalIndex] ?? null : null;

  return { documentIds: [...new Set(documentIds)], ordinalIndex, referenceText };
}
