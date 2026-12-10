import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';

export type DocumentStatus = 'discovered' | 'processing' | 'indexed' | 'failed' | 'deleted';

export type DocumentRecord = {
  id: string;
  relativePath: string;
  name: string;
  fileType: string;
  checksum: string;
  size: number;
  status: DocumentStatus;
  chunkCount: number;
  error: string | null;
  discoveredAt: string;
  indexedAt: string | null;
  updatedAt: string;
};

export type ChunkRecord = {
  chunkId: string;
  documentId: string;
  chunkIndex: number;
  pageNumber: number | null;
  text: string;
  excerpt: string;
  checksum: string;
  embeddingModel: string;
  createdAt: string;
};

export type AppSettings = {
  temperature: number;
  topP: number;
  numPredict: number;
  retrievalTopK: number;
  similarityThreshold: number;
  strictGrounding: boolean;
};

export const DEFAULT_APP_SETTINGS: AppSettings = {
  temperature: 0.2,
  topP: 0.9,
  numPredict: 2048,
  retrievalTopK: 8,
  similarityThreshold: 0.65,
  strictGrounding: true
};

type DocumentRow = {
  id: string;
  relative_path: string;
  name: string;
  file_type: string;
  checksum: string;
  size: number;
  status: DocumentStatus;
  chunk_count: number;
  error: string | null;
  discovered_at: string;
  indexed_at: string | null;
  updated_at: string;
};

type ChunkRow = {
  chunk_id: string;
  document_id: string;
  chunk_index: number;
  page_number: number | null;
  text: string;
  excerpt: string;
  checksum: string;
  embedding_model: string;
  created_at: string;
};

function toDocument(row: DocumentRow): DocumentRecord {
  return {
    id: row.id,
    relativePath: row.relative_path,
    name: row.name,
    fileType: row.file_type,
    checksum: row.checksum,
    size: row.size,
    status: row.status,
    chunkCount: row.chunk_count,
    error: row.error,
    discoveredAt: row.discovered_at,
    indexedAt: row.indexed_at,
    updatedAt: row.updated_at
  };
}

function toChunk(row: ChunkRow): ChunkRecord {
  return {
    chunkId: row.chunk_id,
    documentId: row.document_id,
    chunkIndex: row.chunk_index,
    pageNumber: row.page_number,
    text: row.text,
    excerpt: row.excerpt,
    checksum: row.checksum,
    embeddingModel: row.embedding_model,
    createdAt: row.created_at
  };
}

export class DocumentStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.initialize();
  }

  private initialize(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        relative_path TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        file_type TEXT NOT NULL,
        checksum TEXT NOT NULL,
        size INTEGER NOT NULL,
        status TEXT NOT NULL,
        chunk_count INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        discovered_at TEXT NOT NULL,
        indexed_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS chunks (
        chunk_id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        page_number INTEGER,
        text TEXT NOT NULL,
        excerpt TEXT NOT NULL,
        checksum TEXT NOT NULL,
        embedding_model TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_chunks_document ON chunks(document_id, chunk_index);

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }

  getDocument(id: string): DocumentRecord | null {
    const row = this.db.prepare('SELECT * FROM documents WHERE id = ?').get(id) as DocumentRow | undefined;
    return row ? toDocument(row) : null;
  }

  getDocumentByPath(relativePath: string): DocumentRecord | null {
    const row = this.db.prepare('SELECT * FROM documents WHERE relative_path = ?').get(relativePath) as DocumentRow | undefined;
    return row ? toDocument(row) : null;
  }

  listDocuments(): DocumentRecord[] {
    const rows = this.db.prepare('SELECT * FROM documents ORDER BY name').all() as DocumentRow[];
    return rows.map(toDocument);
  }

  saveDocument(record: DocumentRecord): void {
    this.db.prepare(`
      INSERT INTO documents (id, relative_path, name, file_type, checksum, size, status, chunk_count, error, discovered_at, indexed_at, updated_at)
      VALUES (@id, @relativePath, @name, @fileType, @checksum, @size, @status, @chunkCount, @error, @discoveredAt, @indexedAt, @updatedAt)
      ON CONFLICT(id) DO UPDATE SET
        relative_path = excluded.relative_path,
        name = excluded.name,
        file_type = excluded.file_type,
        checksum = excluded.checksum,
        size = excluded.size,
        status = excluded.status,
        chunk_count = excluded.chunk_count,
        error = excluded.error,
        indexed_at = excluded.indexed_at,
        updated_at = excluded.updated_at
    `).run({
      id: record.id,
      relativePath: record.relativePath,
      name: record.name,
      fileType: record.fileType,
      checksum: record.checksum,
      size: record.size,
      status: record.status,
      chunkCount: record.chunkCount,
      error: record.error,
      discoveredAt: record.discoveredAt,
      indexedAt: record.indexedAt,
      updatedAt: record.updatedAt
    });
  }

  getChunks(documentId: string): ChunkRecord[] {
    const rows = this.db.prepare('SELECT * FROM chunks WHERE document_id = ? ORDER BY chunk_index').all(documentId) as ChunkRow[];
    return rows.map(toChunk);
  }

  getChunksByIds(ids: string[]): ChunkRecord[] {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => '?').join(',');
    const rows = this.db.prepare(
      `SELECT * FROM chunks WHERE chunk_id IN (${placeholders}) ORDER BY document_id, chunk_index`
    ).all(...ids) as ChunkRow[];
    return rows.map(toChunk);
  }

  replaceChunks(chunks: ChunkRecord[]): void {
    if (chunks.length === 0) return;
    const documentId = chunks[0].documentId;
    const remove = this.db.prepare('DELETE FROM chunks WHERE document_id = ?');
    const insert = this.db.prepare(`
      INSERT INTO chunks (chunk_id, document_id, chunk_index, page_number, text, excerpt, checksum, embedding_model, created_at)
      VALUES (@chunkId, @documentId, @chunkIndex, @pageNumber, @text, @excerpt, @checksum, @embeddingModel, @createdAt)
    `);

    this.db.transaction(() => {
      remove.run(documentId);
      for (const chunk of chunks) {
        insert.run({
          chunkId: chunk.chunkId,
          documentId: chunk.documentId,
          chunkIndex: chunk.chunkIndex,
          pageNumber: chunk.pageNumber,
          text: chunk.text,
          excerpt: chunk.excerpt,
          checksum: chunk.checksum,
          embeddingModel: chunk.embeddingModel,
          createdAt: chunk.createdAt
        });
      }
    })();
  }

  deleteChunks(documentId: string): void {
    this.db.prepare('DELETE FROM chunks WHERE document_id = ?').run(documentId);
  }

  deleteDocument(id: string): void {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM chunks WHERE document_id = ?').run(id);
      this.db.prepare('DELETE FROM documents WHERE id = ?').run(id);
    })();
  }

  getSettings(): AppSettings {
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as Array<{ key: string; value: string }>;
    const raw: Record<string, unknown> = {};
    for (const row of rows) {
      try {
        raw[row.key] = JSON.parse(row.value) as unknown;
      } catch {
        raw[row.key] = row.value;
      }
    }
    return normalizeSettings(raw);
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    const current = this.getSettings();
    const next = normalizeSettings({ ...current, ...patch });
    const timestamp = new Date().toISOString();
    const upsert = this.db.prepare(`
      INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `);
    this.db.transaction(() => {
      for (const [key, value] of Object.entries(next)) {
        upsert.run(key, JSON.stringify(value), timestamp);
      }
    })();
    return next;
  }

  close(): void {
    this.db.close();
  }
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const num = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

export function normalizeSettings(input: Partial<Record<keyof AppSettings, unknown>>): AppSettings {
  return {
    temperature: clampNumber(input.temperature, DEFAULT_APP_SETTINGS.temperature, 0, 1),
    topP: clampNumber(input.topP, DEFAULT_APP_SETTINGS.topP, 0, 1),
    numPredict: Math.round(clampNumber(input.numPredict, DEFAULT_APP_SETTINGS.numPredict, 128, 8192)),
    retrievalTopK: Math.round(clampNumber(input.retrievalTopK, DEFAULT_APP_SETTINGS.retrievalTopK, 1, 20)),
    similarityThreshold: clampNumber(input.similarityThreshold, DEFAULT_APP_SETTINGS.similarityThreshold, 0, 1),
    strictGrounding: typeof input.strictGrounding === 'boolean' ? input.strictGrounding : DEFAULT_APP_SETTINGS.strictGrounding
  };
}
