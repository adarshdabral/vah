import { readFile } from 'node:fs/promises';
import * as XLSX from 'xlsx';
import type {
  DatasetCell,
  DatasetColumn,
  DatasetColumnType,
  DatasetRow
} from '../analytics/types.js';

export type TabularDataset = {
  sheetName: string;
  columns: DatasetColumn[];
  rows: DatasetRow[];
};

const MAX_ROWS = 200_000;

function isDate(value: unknown): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

function toIsoDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function looksLikeIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?/.test(value);
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return null;
  const text = value.trim().replace(/,/g, '').replace(/%$/, '');
  if (!text) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeHeader(value: unknown, index: number): string {
  const text = String(value ?? '').trim();
  return text || `Column ${index + 1}`;
}

function uniqueHeaders(values: unknown[]): string[] {
  const seen = new Map<string, number>();
  return values.map((value, index) => {
    const base = normalizeHeader(value, index);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base} (${count + 1})`;
  });
}

function inferType(values: unknown[]): DatasetColumnType {
  const nonEmpty = values.filter((value) => value !== null && value !== undefined && String(value).trim() !== '');
  if (nonEmpty.length === 0) return 'string';
  if (nonEmpty.every((value) => isDate(value))) return 'date';
  const numeric = nonEmpty.filter((value) => toNumber(value) !== null).length;
  if (numeric / nonEmpty.length >= 0.8) return 'number';
  const dates = nonEmpty.filter((value) => isDate(value) || (typeof value === 'string' && looksLikeIsoDate(value))).length;
  if (dates / nonEmpty.length >= 0.8) return 'date';
  return 'string';
}

function normalizeCell(value: unknown, type: DatasetColumnType): DatasetCell {
  if (value === null || value === undefined) return null;
  if (isDate(value)) return toIsoDate(value);
  if (type === 'number') {
    const number = toNumber(value);
    return number === null ? null : number;
  }
  if (type === 'date') {
    const text = String(value).trim();
    return text ? text.slice(0, 10) : null;
  }
  const text = String(value).trim();
  return text ? text : null;
}

/**
 * Reads the first non-empty worksheet into typed rows. Raw cell values are kept
 * so analytics operate on real numbers rather than formatted display strings.
 * This is deliberately separate from the text-page parser used for RAG chunks.
 */
export function tabularFromWorkbook(workbook: XLSX.WorkBook): TabularDataset | null {
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: null,
      raw: true,
      blankrows: false
    });
    const nonEmpty = rawRows.filter(
      (row) => Array.isArray(row) && row.some((cell) => cell !== null && cell !== undefined && String(cell).trim() !== '')
    );
    if (nonEmpty.length < 2) continue;

    const headers = uniqueHeaders(nonEmpty[0] ?? []);
    const dataRows = nonEmpty.slice(1, MAX_ROWS + 1);
    const columns: DatasetColumn[] = headers.map((name, index) => ({
      name,
      type: inferType(dataRows.map((row) => (Array.isArray(row) ? row[index] : null)))
    }));

    const rows: DatasetRow[] = [];
    for (const raw of dataRows) {
      if (!Array.isArray(raw)) continue;
      const row: DatasetRow = {};
      let hasValue = false;
      columns.forEach((column, index) => {
        const value = normalizeCell(raw[index], column.type);
        row[column.name] = value;
        if (value !== null) hasValue = true;
      });
      if (hasValue) rows.push(row);
    }
    if (rows.length === 0) continue;
    return { sheetName, columns, rows };
  }
  return null;
}

export function tabularFromBuffer(buffer: Buffer): TabularDataset | null {
  const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  return tabularFromWorkbook(workbook);
}

export async function readTabularFile(filePath: string): Promise<TabularDataset | null> {
  const buffer = await readFile(filePath);
  if (buffer.length === 0) return null;
  return tabularFromBuffer(buffer);
}
