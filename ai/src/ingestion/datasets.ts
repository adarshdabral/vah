import { readTabularFile } from '../parsing/tabular.js';
import type { DocumentStore } from '../storage/database.js';

export type DatasetSourceFile = {
  id: string;
  name: string;
  absolutePath: string;
  extension: string;
};

/** Only spreadsheet-like files can produce a structured analytics dataset. */
export function isTabularFileName(name: string): boolean {
  return /\.(csv|xlsx|xls)$/i.test(name);
}

/**
 * Parses a physical spreadsheet file into typed rows and persists them next to
 * the document record. Returns false when the file is not tabular or has no
 * usable table. The existing dataset (if any) is cleared when the file no
 * longer contains a table so stale analytics can never be served.
 */
export async function ingestDatasetFromFile(
  file: DatasetSourceFile,
  store: DocumentStore
): Promise<boolean> {
  if (!isTabularFileName(file.name)) return false;

  const tabular = await readTabularFile(file.absolutePath);
  if (!tabular || tabular.rows.length === 0) {
    store.deleteDataset(file.id);
    return false;
  }

  const timestamp = new Date().toISOString();
  const existing = store.getDataset(file.id);
  store.saveDataset({
    documentId: file.id,
    name: file.name,
    fileType: file.extension.replace(/^\./, '').toLowerCase(),
    sheetName: tabular.sheetName,
    rowCount: tabular.rows.length,
    columns: tabular.columns,
    createdAt: existing?.createdAt ?? timestamp,
    updatedAt: timestamp
  });
  store.replaceDatasetRows(file.id, tabular.rows);
  return true;
}

/**
 * Backfills a dataset for an already-indexed file whose checksum did not change.
 * Existing rows are left untouched to avoid unnecessary rewrites.
 */
export async function ensureDatasetFromFile(
  file: DatasetSourceFile,
  store: DocumentStore
): Promise<boolean> {
  if (!isTabularFileName(file.name)) return false;
  if (store.getDataset(file.id)) return true;
  return ingestDatasetFromFile(file, store);
}
