import { readFile } from 'node:fs/promises';
import type { ParsedPage } from './types.js';

export async function parseTxt(filePath: string): Promise<ParsedPage[]> {
  const text = await readFile(filePath, 'utf8');
  return [{ pageNumber: null, text }];
}
