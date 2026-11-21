import { describe, expect, it } from 'vitest';
import { chunkPages } from '../src/chunking/recursive-splitter.js';

describe('recursive chunking', () => {
  const paragraphs = Array.from({ length: 12 }, (_, index) =>
    `Paragraph number ${index + 1} contains a distinct sentence about topic ${index + 1}.`);

  it('preserves order, page numbers and unique chunk ids', () => {
    const chunks = chunkPages(
      [
        { pageNumber: 1, text: paragraphs.slice(0, 6).join('\n\n') },
        { pageNumber: 2, text: paragraphs.slice(6).join('\n\n') }
      ],
      { chunkSize: 120, overlap: 20, documentId: 'doc-1' }
    );

    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.map((chunk) => chunk.chunkIndex)).toEqual(chunks.map((_, index) => index));
    expect(new Set(chunks.map((chunk) => chunk.chunkId)).size).toBe(chunks.length);
    expect(chunks.every((chunk) => chunk.chunkId.startsWith('doc-1:'))).toBe(true);
    expect(chunks.some((chunk) => chunk.pageNumber === 1)).toBe(true);
    expect(chunks.some((chunk) => chunk.pageNumber === 2)).toBe(true);
    expect(chunks.every((chunk) => chunk.text.length <= 120)).toBe(true);
  });

  it('returns no chunks for empty pages', () => {
    expect(chunkPages([{ pageNumber: null, text: '' }], {
      chunkSize: 100,
      overlap: 10,
      documentId: 'doc-2'
    })).toEqual([]);
  });

  it('reports null page numbers for text documents', () => {
    const chunks = chunkPages([{ pageNumber: null, text: paragraphs.join('\n\n') }], {
      chunkSize: 200,
      overlap: 40,
      documentId: 'doc-3'
    });
    expect(chunks.every((chunk) => chunk.pageNumber === null)).toBe(true);
  });
});
