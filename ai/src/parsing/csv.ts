import { readFile } from 'node:fs/promises';
import type { ParsedPage } from './types.js';
import { readWorkbook, workbookToPages } from './spreadsheet.js';

/**
 * CSV is parsed through the same SheetJS workbook pipeline as XLSX so that
 * headers, sheet summaries and row batches remain compatible.
 */
export async function parseCsv(filePath: string): Promise<ParsedPage[]> {
  const buffer = await readFile(filePath);
  if (buffer.length === 0) return [];
  const workbook = readWorkbook(buffer);
  return workbookToPages(workbook);
}
