import { describe, expect, it } from 'vitest';
import { evaluateEvidence } from '../src/evidence/sufficiency.js';
import type { RetrievedChunk } from '../src/vector/pinecone-client.js';

function chunk(id: string, score: number, excerpt: string, documentId = 'doc-1'): RetrievedChunk {
  return {
    id,
    score,
    metadata: {
      documentId,
      documentName: `${documentId}.txt`,
      fileType: 'txt',
      chunkId: id,
      chunkIndex: Number(id.split(':')[1] ?? 0),
      pageNumber: -1,
      checksum: 'abc',
      embeddingModel: 'nomic-embed-text',
      excerpt
    }
  };
}

const richExcerpt =
  'Eligibility requirements include an active account, a verified email address, and a completed profile. ' +
  'Applicants must also accept the terms before their application can be reviewed by the committee.';

describe('evidence sufficiency', () => {
  it('rejects empty candidate sets', () => {
    const result = evaluateEvidence('What are the eligibility requirements?', [], 0.5);
    expect(result.sufficient).toBe(false);
    expect(result.reason).toContain('no candidate chunks');
  });

  it('rejects results below the similarity threshold', () => {
    const result = evaluateEvidence('eligibility requirements', [chunk('doc-1:0', 0.45, richExcerpt)], 0.5);
    expect(result.sufficient).toBe(false);
    expect(result.reason).toContain('below threshold');
  });

  it('accepts relevant, term-covering evidence above the threshold', () => {
    const result = evaluateEvidence('eligibility requirements', [chunk('doc-1:0', 0.88, richExcerpt)], 0.5);
    expect(result.sufficient).toBe(true);
    expect(result.coverage).toBe(1);
    expect(result.uniqueDocuments).toBe(1);
  });

  it('accepts a realistic nomic-embed-text score for on-topic evidence', () => {
    // nomic-embed-text commonly scores relevant passages around 0.5–0.7 and
    // unrelated passages around 0.4–0.48; the old 0.65 gate discarded valid hits.
    const productExcerpt =
      'Product Name breakdown: Trail Jacket: 24 orders; Daypack: 20 orders; Water Bottle: 19 orders. ' +
      'These product names are taken from the orders spreadsheet.';
    const result = evaluateEvidence('list the product names', [chunk('doc-1:0', 0.55, productExcerpt)], 0.5);
    expect(result.sufficient).toBe(true);
    expect(result.topScore).toBeGreaterThanOrEqual(0.5);
  });

  it('allows four consistent chunks to compensate for sparse term overlap', () => {
    const candidates = Array.from({ length: 4 }, (_, index) =>
      chunk(`doc-1:${index}`, 0.8, 'The policy describes several separate conditions and review steps for applicants in this program.'));
    const result = evaluateEvidence('eligibility requirements', candidates, 0.5);
    expect(result.sufficient).toBe(true);
    expect(result.candidateCount).toBe(4);
  });
});
