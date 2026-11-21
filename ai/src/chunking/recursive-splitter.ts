import type { ParsedPage } from '../parsing/types.js';

export type SourceChunk = {
  chunkId: string;
  chunkIndex: number;
  pageNumber: number | null;
  text: string;
};

export type ChunkingOptions = {
  chunkSize: number;
  overlap: number;
  documentId: string;
};

function splitIntoPieces(text: string, chunkSize: number): string[] {
  for (const separator of ['\n\n', '\n', '. ', ' ']) {
    if (!text.includes(separator)) continue;
    const parts = text.split(separator).map((part) => part.trim()).filter(Boolean);
    if (parts.length < 2) continue;

    return parts.flatMap((part) => part.length > chunkSize ? splitIntoPieces(part, chunkSize) : [part]);
  }
  return [text];
}

function chunksFromText(text: string, chunkSize: number, overlap: number): string[] {
  const pieces = splitIntoPieces(text, chunkSize);
  const chunks: string[] = [];
  let current = '';

  for (const piece of pieces) {
    const candidate = current ? `${current} ${piece}` : piece;

    if (candidate.length <= chunkSize) {
      current = candidate;
      continue;
    }

    if (current) chunks.push(current);
    const tail = current.slice(-overlap).trim();
    current = tail && `${tail} ${piece}`.length <= chunkSize ? `${tail} ${piece}` : piece;
  }

  if (current) chunks.push(current);
  return chunks.filter((chunk) => chunk.trim().length > 0);
}

export function chunkPages(pages: ParsedPage[], options: ChunkingOptions): SourceChunk[] {
  const chunks: SourceChunk[] = [];

  for (const page of pages) {
    for (const text of chunksFromText(page.text, options.chunkSize, options.overlap)) {
      const chunkIndex = chunks.length;
      chunks.push({
        chunkId: `${options.documentId}:${chunkIndex}`,
        chunkIndex,
        pageNumber: page.pageNumber,
        text
      });
    }
  }

  return chunks;
}
