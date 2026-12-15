import { parseCsv } from './csv.js';
import { parseDocx } from './docx.js';
import { parsePdf } from './pdf.js';
import { parseTxt } from './txt.js';
import { parseXlsx } from './xlsx.js';
import type { ParsedPage } from './types.js';

const parsers: Record<string, (filePath: string) => Promise<ParsedPage[]>> = {
  '.pdf': parsePdf,
  '.docx': parseDocx,
  '.txt': parseTxt,
  '.xlsx': parseXlsx,
  '.csv': parseCsv
};

export const supportedExtensions = Object.keys(parsers);

export function isSupportedFile(name: string): boolean {
  return supportedExtensions.some((extension) => name.toLowerCase().endsWith(extension));
}

export async function parseDocument(filePath: string, extension: string): Promise<ParsedPage[]> {
  const parser = parsers[extension.toLowerCase()];
  if (!parser) {
    throw new Error(`Unsupported file type: ${extension}`);
  }
  const pages = await parser(filePath);
  return pages.filter((page) => page.text.trim().length > 0);
}
