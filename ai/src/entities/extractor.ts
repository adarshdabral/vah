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
  const documentIds = documents
    .filter((document) => {
      const name = document.name.toLowerCase();
      const stem = name.replace(/\.[^.]+$/, '');
      return lowered.includes(name) || lowered.includes(stem);
    })
    .map((document) => document.id);

  const ordinalMatch = lowered.match(/\b(first|second|third|fourth|fifth)\b/);
  const ordinalIndex = ordinalMatch ? ordinals[ordinalMatch[1]] : null;
  const items = ordinalIndex === null ? [] : listItemsFromLastAssistant(history);
  const referenceText = ordinalIndex !== null ? items[ordinalIndex] ?? null : null;

  return { documentIds, ordinalIndex, referenceText };
}
