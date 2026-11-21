import type { DocumentRecord } from '../storage/database.js';
import type { HistoryMessage } from '../types.js';
import type { ExtractedEntities } from '../entities/extractor.js';

export function normalizeMessage(message: string): string {
  return message.replace(/\s+/g, ' ').trim();
}

export function selectHistory(history: HistoryMessage[], maxTurns = 6): HistoryMessage[] {
  return history.slice(-maxTurns * 2).filter((message) => message.content.trim().length > 0);
}

export function buildUnderstanding(
  message: string,
  history: HistoryMessage[],
  entities: ExtractedEntities,
  documents: DocumentRecord[]
): string {
  const parts = [message];

  if (entities.referenceText) {
    parts.push(`Resolved reference: the user is referring to "${entities.referenceText}".`);
  }
  if (entities.documentIds.length > 0) {
    const names = documents
      .filter((document) => entities.documentIds.includes(document.id))
      .map((document) => document.name);
    parts.push(`Referenced documents: ${names.join(', ')}.`);
  }

  const available = documents.filter((document) => document.status === 'indexed');
  parts.push(`Indexed documents available: ${available.length ? available.map((document) => document.name).join(', ') : 'none'}.`);

  if (history.length > 0) {
    const recent = history.slice(-4).map((item) => `${item.role}: ${item.content}`).join('\n');
    parts.push(`Recent conversation:\n${recent}`);
  }

  return parts.join('\n\n');
}
