import { describe, expect, it } from 'vitest';
import { stripInvalidCitationMarkers } from '../src/response/clean.js';

describe('invalid citation marker cleanup', () => {
  it('removes bracketed labels that are not source citations', () => {
    expect(stripInvalidCitationMarkers('A valid claim [S1] and a stray [Intermediate summaries].'))
      .toBe('A valid claim [S1] and a stray .');
  });

  it('preserves real citations and markdown links', () => {
    const text = 'See [S2] and [the handbook](https://example.com).';
    expect(stripInvalidCitationMarkers(text)).toBe(text);
  });

  it('does not remove bracketed words that are longer than the label limit', () => {
    const text = 'A [very long bracketed phrase that should remain untouched for now] here.';
    expect(stripInvalidCitationMarkers(text)).toBe(text);
  });
});
