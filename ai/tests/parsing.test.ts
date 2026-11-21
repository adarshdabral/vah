import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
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
    expect(supportedExtensions).toEqual(['.pdf', '.docx', '.txt']);
    expect(isSupportedFile('MANUAL.TXT')).toBe(true);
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

  it('rejects unsupported file types', async () => {
    await expect(parseDocument('/does/not/matter.md', '.md')).rejects.toThrow('Unsupported file type');
  });
});
