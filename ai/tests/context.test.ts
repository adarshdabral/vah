import { describe, expect, it } from 'vitest';
import { buildGenerationMessages, buildSources, sourceKindLabel, sourceText } from '../src/context/builder.js';
import { toSourceReferences } from '../src/response/generator.js';
import { extractEntities } from '../src/entities/extractor.js';
import { buildUnderstanding, normalizeMessage, selectHistory } from '../src/understanding/context.js';
import type { RetrievedChunk } from '../src/vector/pinecone-client.js';
import type { DocumentRecord } from '../src/storage/database.js';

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

describe('conversation understanding', () => {
  it('normalizes whitespace and trims messages', () => {
    expect(normalizeMessage('  What   about \n the  second? ')).toBe('What about the second?');
  });

  it('selects only the most recent turns', () => {
    const history = Array.from({ length: 20 }, (_, index) => ({
      role: (index % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: `message ${index}`
    }));
    const selected = selectHistory(history, 3);
    expect(selected).toHaveLength(6);
    expect(selected[0].content).toBe('message 14');
  });

  it('resolves ordinal references from the previous assistant list', () => {
    const history = [
      { role: 'user' as const, content: 'What are the eligibility requirements?' },
      { role: 'assistant' as const, content: '1. Active account\n2. Verified email\n3. Completed profile' }
    ];
    const entities = extractEntities('What about the second one?', history, documents);
    expect(entities.ordinalIndex).toBe(1);
    expect(entities.referenceText).toBe('Verified email');
  });

  it('detects document names mentioned in the message', () => {
    const entities = extractEntities('Summarize policy.txt please', [], documents);
    expect(entities.documentIds).toEqual(['doc-1']);
  });

  it('prefers full local chunk text over the short retrieval excerpt', () => {
    const chunk: RetrievedChunk = {
      id: 'doc-1:0',
      score: 0.9,
      metadata: {
        documentId: 'doc-1',
        documentName: 'policy.txt',
        fileType: 'txt',
        chunkId: 'doc-1:0',
        chunkIndex: 0,
        pageNumber: -1,
        checksum: 'abc',
        embeddingModel: 'nomic-embed-text',
        excerpt: 'short excerpt',
        fullText: 'short excerpt with the complete section about vacation days'
      }
    };
    expect(sourceText(chunk)).toBe('short excerpt with the complete section about vacation days');
    delete chunk.metadata.fullText;
    expect(sourceText(chunk)).toBe('short excerpt');
  });

  it('lists only valid citation markers in the generation prompt', () => {
    const chunk: RetrievedChunk = {
      id: 'doc-1:0',
      score: 0.9,
      metadata: {
        documentId: 'doc-1',
        documentName: 'policy.txt',
        fileType: 'txt',
        chunkId: 'doc-1:0',
        chunkIndex: 0,
        pageNumber: -1,
        checksum: 'abc',
        embeddingModel: 'nomic-embed-text',
        excerpt: 'short excerpt',
        fullText: 'full text'
      }
    };
    const messages = buildGenerationMessages('question', [chunk], null);
    expect(messages[0].content).toContain('Only these citation markers are valid: S1.');
  });

  it('labels uploaded files, business profile and memories as distinct sources', () => {
    const makeChunk = (
      id: string,
      sourceType: 'file' | 'business_profile' | 'business_memory',
      documentName: string
    ): RetrievedChunk => ({
      id,
      score: 0.9,
      metadata: {
        documentId: sourceType === 'file' ? 'doc-1' : id,
        documentName,
        fileType: sourceType === 'file' ? 'txt' : 'business',
        sourceType,
        chunkId: id,
        chunkIndex: 0,
        pageNumber: -1,
        checksum: 'abc',
        embeddingModel: 'nomic-embed-text',
        excerpt: `${sourceType} evidence`,
        fullText: `${sourceType} evidence`
      }
    });

    const chunks = [
      makeChunk('doc-1:0', 'file', 'policy.txt'),
      makeChunk('business-profile:0', 'business_profile', 'Business profile'),
      makeChunk('business-memory:1:0', 'business_memory', 'Business memory')
    ];

    expect(chunks.map(sourceKindLabel)).toEqual(['Uploaded document', 'Business profile', 'Business memory']);

    const messages = buildGenerationMessages('What do we know?', chunks, null);
    const sourceBlock = messages[1].content;
    expect(sourceBlock).toContain('<source id="S1" kind="Uploaded document"');
    expect(sourceBlock).toContain('<source id="S2" kind="Business profile"');
    expect(sourceBlock).toContain('<source id="S3" kind="Business memory"');

    const { sources, labelled } = buildSources(chunks);
    const references = toSourceReferences(labelled, sources);
    expect(references.map((reference) => reference.sourceType)).toEqual([
      'file',
      'business_profile',
      'business_memory'
    ]);
  });

  it('treats legacy vectors without a source type as uploaded files', () => {
    const legacy: RetrievedChunk = {
      id: 'legacy:0',
      score: 0.8,
      metadata: {
        documentId: 'legacy',
        documentName: 'legacy.pdf',
        fileType: 'pdf',
        chunkId: 'legacy:0',
        chunkIndex: 0,
        pageNumber: -1,
        checksum: 'abc',
        embeddingModel: 'nomic-embed-text',
        excerpt: 'legacy evidence'
      }
    };
    expect(sourceKindLabel(legacy)).toBe('Uploaded document');
    const { sources, labelled } = buildSources([legacy]);
    expect(toSourceReferences(labelled, sources)[0].sourceType).toBe('file');
  });

  it('includes resolved context and indexed document names', () => {
    const understanding = buildUnderstanding(
      'What about the second one?',
      [{ role: 'assistant', content: '1. Active account\n2. Verified email' }],
      { documentIds: ['doc-1'], ordinalIndex: 1, referenceText: 'Verified email' },
      documents
    );
    expect(understanding).toContain('Verified email');
    expect(understanding).toContain('policy.txt');
    expect(understanding).toContain('Recent conversation');
  });
});
