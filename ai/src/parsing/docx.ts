import { readFile } from 'node:fs/promises';
import mammoth from 'mammoth';
import type { ParsedPage } from './types.js';

export async function parseDocx(filePath: string): Promise<ParsedPage[]> {
  const buffer = await readFile(filePath);
  const result = await mammoth.extractRawText({ buffer });
  return [{ pageNumber: null, text: result.value }];
}
