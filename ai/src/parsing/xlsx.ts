import { readFile } from 'node:fs/promises';
import type { ParsedPage } from './types.js';
import { readWorkbook, workbookToPages } from './spreadsheet.js';

/** Reuses the shared spreadsheet pipeline; behavior is unchanged for XLSX. */
export async function parseXlsx(filePath: string): Promise<ParsedPage[]> {
  const buffer = await readFile(filePath);
  return workbookToPages(readWorkbook(buffer));
}
