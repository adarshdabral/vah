import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { cleanText } from '../src/parsing/clean.js';
import { isSupportedFile, parseDocument, supportedExtensions } from '../src/parsing/index.js';
import { parseTxt } from '../src/parsing/txt.js';

let tempDir: string | null = null;

afterEach(async () => {
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
  tempDir = null;
});

describe('text extraction and cleaning', () => {
  it('normalizes whitespace and control characters', () => {
    const cleaned = cleanText('Hello\r\n\r\n\r\nWorld\u0001   spaced');
    expect(cleaned).toBe('Hello\n\nWorld spaced');
  });

  it('advertises only the supported extensions', () => {
    expect(supportedExtensions).toEqual(['.pdf', '.docx', '.txt', '.xlsx', '.csv']);
    expect(isSupportedFile('MANUAL.TXT')).toBe(true);
    expect(isSupportedFile('report.XLSX')).toBe(true);
    expect(isSupportedFile('orders.CSV')).toBe(true);
    expect(isSupportedFile('notes.md')).toBe(false);
  });

  it('parses a text file into a single page', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'ka-parse-'));
    const path = join(tempDir, 'notes.txt');
    await writeFile(path, 'Line one\nLine two', 'utf8');

    const pages = await parseTxt(path);
    expect(pages).toHaveLength(1);
    expect(pages[0].pageNumber).toBeNull();
    expect(pages[0].text).toContain('Line two');

    const routed = await parseDocument(path, '.txt');
    expect(routed[0].text).toBe(pages[0].text);
  });

  it('parses an xlsx workbook into sheet pages', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'ka-parse-'));
    const path = join(tempDir, 'data.xlsx');
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      ['Name', 'Role'],
      ['Adarsh', 'Engineer']
    ]);
    XLSX.utils.book_append_sheet(workbook, sheet, 'People');
    await writeFile(path, XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }));

    const pages = await parseDocument(path, '.xlsx');
    expect(pages.length).toBeGreaterThanOrEqual(2);
    expect(pages[0].text).toContain('Sheet: People');
    expect(pages[0].text).toContain('Summary');
    expect(pages[0].text).toContain('Total data rows: 1');
    expect(pages.some((page) => page.text.includes('Adarsh') && page.text.includes('Engineer'))).toBe(true);
  });

  it('parses CSV into the same summary and row-batch shape as XLSX', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'ka-parse-'));
    const path = join(tempDir, 'orders.csv');
    await writeFile(
      path,
      'Product,Revenue,Category\nWidget,100,Hardware\nGadget,50,Software\n',
      'utf8'
    );

    const pages = await parseDocument(path, '.csv');
    expect(pages.length).toBeGreaterThanOrEqual(2);
    expect(pages[0].text).toContain('Summary');
    expect(pages[0].text).toContain('Total data rows: 2');
    expect(pages[0].text).toContain('Columns: Product, Revenue, Category');
    expect(pages[0].text).toContain('Revenue total: 150');
    expect(pages[0].text).toContain('Category breakdown');
    expect(pages.some((page) => page.text.includes('Product: Widget') && page.text.includes('Revenue: 100'))).toBe(true);
  });

  it('rejects unsupported file types', async () => {
    await expect(parseDocument('/does/not/matter.md', '.md')).rejects.toThrow('Unsupported file type');
  });
});
