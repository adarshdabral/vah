import * as XLSX from 'xlsx';
import type { ParsedPage } from './types.js';

export const ROWS_PER_PAGE = 20;

function formatValue(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return String(value ?? '').trim();
}

function rowToLine(headers: string[], row: unknown[]): string {
  const parts: string[] = [];
  for (let i = 0; i < headers.length; i += 1) {
    const header = headers[i]?.trim();
    if (!header) continue;
    const value = formatValue(row[i]);
    if (!value) continue;
    parts.push(`${header}: ${value}`);
  }
  return parts.join(' | ');
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const text = String(value ?? '').trim().replace(/,/g, '');
  if (!text) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

export function summarizeSheet(name: string, headers: string[], dataRows: unknown[][]): string {
  const lines: string[] = [
    `Sheet: ${name}`,
    'Summary',
    `Total data rows: ${dataRows.length}`,
    `Columns: ${headers.filter(Boolean).join(', ')}`
  ];

  const objects = dataRows.map((row) => {
    const obj: Record<string, unknown> = {};
    headers.forEach((header, index) => {
      if (!header) return;
      obj[header] = Array.isArray(row) ? row[index] : '';
    });
    return obj;
  });

  const numericCandidates = ['Revenue', 'Profit', 'Cost', 'Quantity', 'Unit Price', 'Discount'];
  for (const key of numericCandidates) {
    if (!headers.includes(key)) continue;
    const values = objects.map((o) => toNumber(o[key])).filter((v): v is number => v !== null);
    if (values.length === 0) continue;
    const total = values.reduce((a, b) => a + b, 0);
    lines.push(`${key} total: ${Number(total.toFixed(2))}`);
    lines.push(`${key} average: ${Number((total / values.length).toFixed(2))}`);
  }

  const groupCandidates = ['Category', 'Status', 'Region', 'Channel', 'Product Name', 'Customer Name'];
  for (const key of groupCandidates) {
    if (!headers.includes(key)) continue;
    const counts = new Map<string, { count: number; revenue: number; profit: number }>();
    for (const o of objects) {
      const label = String(o[key] ?? '').trim();
      if (!label) continue;
      const entry = counts.get(label) ?? { count: 0, revenue: 0, profit: 0 };
      entry.count += 1;
      entry.revenue += toNumber(o['Revenue']) ?? 0;
      entry.profit += toNumber(o['Profit']) ?? 0;
      counts.set(label, entry);
    }
    const entries = [...counts.entries()].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]));
    if (entries.length === 0) continue;
    const limit = key === 'Product Name' || key === 'Customer Name' ? 10 : entries.length;
    const rendered = entries.slice(0, limit).map(([label, v]) => {
      const parts = [`${label}: ${v.count} records`];
      if (headers.includes('Revenue')) parts.push(`revenue ${Number(v.revenue.toFixed(2))}`);
      if (headers.includes('Profit')) parts.push(`profit ${Number(v.profit.toFixed(2))}`);
      return parts.join(', ');
    });
    lines.push(`${key} breakdown: ${rendered.join('; ')}`);
  }

  return lines.join('\n');
}

/**
 * Converts a workbook (XLSX or CSV loaded by SheetJS) into the same page model.
 * Every sheet gets a summary page followed by 20-row pages that preserve
 * column-name/value relationships.
 */
export function workbookToPages(workbook: XLSX.WorkBook): ParsedPage[] {
  const pages: ParsedPage[] = [];

  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
      raw: false,
      dateNF: 'yyyy-mm-dd'
    }) as unknown[][];

    const nonEmptyRows = rows.filter(
      (row) => Array.isArray(row) && row.some((cell) => String(cell ?? '').trim().length > 0)
    );
    if (nonEmptyRows.length === 0) continue;

    const headers = (nonEmptyRows[0] ?? []).map((cell) => String(cell ?? '').trim());
    const dataRows = nonEmptyRows.slice(1);
    if (headers.length === 0 || dataRows.length === 0) {
      pages.push({ pageNumber: pages.length + 1, text: `Sheet: ${name}` });
      continue;
    }

    pages.push({ pageNumber: pages.length + 1, text: summarizeSheet(name, headers, dataRows) });

    for (let start = 0; start < dataRows.length; start += ROWS_PER_PAGE) {
      const batch = dataRows.slice(start, start + ROWS_PER_PAGE);
      const lines = batch
        .map((row) => rowToLine(headers, Array.isArray(row) ? row : []))
        .filter((line) => line.length > 0);
      if (lines.length === 0) continue;
      pages.push({
        pageNumber: pages.length + 1,
        text: [`Sheet: ${name}`, `Columns: ${headers.filter(Boolean).join(', ')}`, ...lines].join('\n')
      });
    }
  }

  return pages;
}

export function readWorkbook(buffer: Buffer): XLSX.WorkBook {
  return XLSX.read(buffer, { type: 'buffer', cellDates: true, raw: false });
}
