import { describe, expect, it } from 'vitest';
import { buildSources } from '../src/context/builder.js';
import { validateGrounding } from '../src/response/grounding.js';
import type { RetrievedChunk } from '../src/vector/pinecone-client.js';
import { makeConfig } from './helpers.js';

const candidate: RetrievedChunk = {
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
    excerpt: 'The plan includes annual dental coverage and a contribution toward gym memberships.'
  }
};

function fetchReturning(supported: boolean): typeof fetch {
  return (async () => ({
    ok: true,
    json: async () => ({
      message: {
        content: JSON.stringify({
          supported,
          unsupportedClaims: supported ? [] : ['The answer mentions a benefit year not found in the source.']
        })
      }
    })
  })) as unknown as typeof fetch;
}

describe('response grounding validation', () => {
  const config = makeConfig();

  it('rejects answers with no citations', async () => {
    const { sources } = buildSources([candidate]);
    const result = await validateGrounding(config, 'The plan covers dental care.', sources, fetchReturning(true));
    expect(result.grounded).toBe(false);
    expect(result.reason).toContain('no citations');
  });

  it('rejects fabricated citation markers', async () => {
    const { sources } = buildSources([candidate]);
    const result = await validateGrounding(config, 'The plan covers dental care [S9].', sources, fetchReturning(true));
    expect(result.grounded).toBe(false);
    expect(result.reason).toContain('invalid citations');
  });

  it('accepts a cited answer that the verifier supports', async () => {
    const { sources } = buildSources([candidate]);
    const result = await validateGrounding(
      config,
      'The plan includes annual dental coverage [S1].',
      sources,
      fetchReturning(true)
    );
    expect(result.grounded).toBe(true);
  });

  it('rejects a cited answer that the verifier finds unsupported', async () => {
    const { sources } = buildSources([candidate]);
    const result = await validateGrounding(
      config,
      'The plan began in 2019 [S1].',
      sources,
      fetchReturning(false)
    );
    expect(result.grounded).toBe(false);
    expect(result.reason).toContain('unsupported claims');
  });

  it('rejects when no sources are available', async () => {
    const result = await validateGrounding(config, 'An answer [S1].', {}, fetchReturning(true));
    expect(result.grounded).toBe(false);
    expect(result.reason).toContain('no sources');
  });
});
