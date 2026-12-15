import type { DocumentRecord } from '../storage/database.js';

export type FolderFileAnalytics = {
  id: string;
  name: string;
  relativePath: string;
  fileType: string;
  status: DocumentRecord['status'];
  chunks: number;
  bytes: number;
  indexedAt: string | null;
  updatedAt: string;
  /** Share of this folder's indexed chunks, 0–1. */
  shareOfFolder: number;
};

export type DocumentFolder = {
  id: string;
  name: string;
  description: string;
  fileCount: number;
  indexedCount: number;
  chunks: number;
  bytes: number;
  files: FolderFileAnalytics[];
};

type FolderDefinition = {
  id: string;
  name: string;
  description: string;
  types: string[];
};

const FOLDER_DEFINITIONS: FolderDefinition[] = [
  {
    id: 'spreadsheets',
    name: 'Spreadsheets',
    description: 'CSV and XLSX business data',
    types: ['csv', 'xlsx']
  },
  {
    id: 'pdf',
    name: 'PDF documents',
    description: 'PDF files',
    types: ['pdf']
  },
  {
    id: 'word',
    name: 'Word documents',
    description: 'DOCX files',
    types: ['docx']
  },
  {
    id: 'text',
    name: 'Text files',
    description: 'TXT files',
    types: ['txt']
  }
];

const OTHER_FOLDER: FolderDefinition = {
  id: 'other',
  name: 'Other files',
  description: 'Files outside the standard supported types',
  types: []
};

/**
 * Groups uploaded files into stable folders by file type and computes per-file
 * analytics within each folder. Deleted rows are excluded because they no longer
 * represent an uploaded document. Only real persisted values are used.
 */
export function buildDocumentFolders(files: DocumentRecord[]): DocumentFolder[] {
  const active = files.filter((file) => file.status !== 'deleted');

  const folders: DocumentFolder[] = [];
  for (const definition of [...FOLDER_DEFINITIONS, OTHER_FOLDER]) {
    const matching = active.filter((file) => definition.types.length === 0
      ? !FOLDER_DEFINITIONS.some((known) => known.types.includes(file.fileType))
      : definition.types.includes(file.fileType));
    if (matching.length === 0) continue;

    const chunks = matching.reduce((sum, file) => sum + file.chunkCount, 0);
    const filesWithShare: FolderFileAnalytics[] = matching
      .slice()
      .sort((a, b) => b.chunkCount - a.chunkCount || a.name.localeCompare(b.name))
      .map((file) => ({
        id: file.id,
        name: file.name,
        relativePath: file.relativePath,
        fileType: file.fileType,
        status: file.status,
        chunks: file.chunkCount,
        bytes: file.size,
        indexedAt: file.indexedAt,
        updatedAt: file.updatedAt,
        shareOfFolder: chunks > 0 ? file.chunkCount / chunks : 0
      }));

    folders.push({
      id: definition.id,
      name: definition.name,
      description: definition.description,
      fileCount: matching.length,
      indexedCount: matching.filter((file) => file.status === 'indexed').length,
      chunks,
      bytes: matching.reduce((sum, file) => sum + file.size, 0),
      files: filesWithShare
    });
  }
  return folders;
}
