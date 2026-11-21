import { describe, expect, it } from 'vitest';
import { classifyIntent } from '../src/intent/classifier.js';
import { intentSchema } from '../src/intent/registry.js';
import type { DocumentRecord } from '../src/storage/database.js';
import { makeConfig } from './helpers.js';

const documents: DocumentRecord[] = [{
  id: 'doc-1',
  relativePath: 'policy.txt',
  name: 'policy.txt',
  fileType: 'txt',
  checksum: 'abc',
  size: 100,
  status: 'indexed',
  chunkCount: 3,
  error: null,
  discoveredAt: '2026-01-01T00:00:00.000Z',
  indexedAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
}];

const config = makeConfig();
const failingFetch = (async () => { throw new Error('offline'); }) as unknown as typeof fetch;

describe('intent classification', () => {
  it('falls back to deterministic rules when the classifier is unavailable', async () => {
    const greeting = await classifyIntent(config, 'hello', documents, failingFetch);
    expect(greeting.intent).toBe('GENERAL_CONVERSATION');

    const summary = await classifyIntent(config, 'Summarize the whole document', documents, failingFetch);
    expect(summary.intent).toBe('DOCUMENT_SUMMARIZATION');

    const comparison = await classifyIntent(config, 'Compare the two documents', documents, failingFetch);
    expect(comparison.intent).toBe('MULTI_DOCUMENT_ANALYSIS');
  });

  it('uses structured LLM output when available', async () => {
    const fetchImpl = (async () => ({
      ok: true,
      json: async () => ({
        message: {
          content: JSON.stringify({
            intent: 'OUT_OF_SCOPE',
            factual: true,
            needsClarification: false,
            reason: 'unrelated factual request'
          })
        }
      })
    })) as unknown as typeof fetch;

    const result = await classifyIntent(config, 'Who won the World Cup in 1998?', documents, fetchImpl);
    expect(result.intent).toBe('OUT_OF_SCOPE');
    expect(result.factual).toBe(true);
  });

  it('validates classification payloads with a strict schema', () => {
    expect(() => intentSchema.parse({ intent: 'NOT_AN_INTENT', factual: true, needsClarification: false, reason: 'x' })).toThrow();
    expect(intentSchema.parse({ intent: 'QUESTION_ANSWERING', factual: true, needsClarification: false, reason: 'x' })).toMatchObject({
      intent: 'QUESTION_ANSWERING'
    });
  });
});
