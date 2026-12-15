import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import type { DatasetColumn, DatasetRecord, DatasetRow } from '../analytics/types.js';

export type DocumentStatus = 'discovered' | 'processing' | 'indexed' | 'failed' | 'deleted';

export type KnowledgeSourceType = 'file' | 'business_profile' | 'business_memory';

export type DocumentRecord = {
  id: string;
  relativePath: string;
  name: string;
  fileType: string;
  /** Defaults to 'file'. Virtual business records use business_profile / business_memory. */
  sourceType?: KnowledgeSourceType;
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
  similarityThreshold: 0.5,
  strictGrounding: true
};

export type BusinessProfileRecord = {
  id: string;
  data: Record<string, unknown>;
  updatedAt: string;
  version: number;
};

export type MemoryStatus = 'candidate' | 'active' | 'conflict' | 'rejected' | 'superseded' | 'deleted';

export type BusinessMemoryRecord = {
  id: string;
  category: string;
  memoryType: string;
  statement: string;
  normalizedStatement: string;
  status: MemoryStatus;
  confidence: number;
  sourceConversationId: string;
  sourceMessageIds: string[];
  evidence: unknown[];
  supersedesId: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
};

export type StrategyEvidenceStatus = 'sufficient' | 'insufficient';

export type BusinessStrategyRecord = {
  id: string;
  category: string;
  title: string;
  problemOpportunity: string;
  evidence: unknown[];
  reasoning: string;
  actions: unknown[];
  expectedOutcome: string;
  priority: 'High' | 'Medium' | 'Low' | string;
  risks: unknown[];
  assumptions: unknown[];
  successMetrics: unknown[];
  missingInformation: string[];
  evidenceStatus: StrategyEvidenceStatus;
  sourceRefs: unknown[];
  model: string;
  createdAt: string;
};

export type MemoryExtractionRun = {
  id: string;
  conversationId: string;
  assistantMessageId: string;
  status: 'running' | 'completed' | 'failed';
  error: string | null;
  createdAt: string;
  updatedAt: string;
};

type DocumentRow = {
  id: string;
  relative_path: string;
  name: string;
  file_type: string;
  source_type: KnowledgeSourceType | null;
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

type ProfileRow = {
  id: string;
  data_json: string;
  updated_at: string;
  version: number;
};

type MemoryRow = {
  id: string;
  category: string;
  memory_type: string;
  statement: string;
  normalized_statement: string;
  status: MemoryStatus;
  confidence: number;
  source_conversation_id: string;
  source_message_ids_json: string;
  evidence_json: string;
  supersedes_id: string | null;
  created_at: string;
  updated_at: string;
  version: number;
};

type StrategyRow = {
  id: string;
  category: string;
  title: string;
  problem_opportunity: string;
  evidence_json: string;
  reasoning: string;
  actions_json: string;
  expected_outcome: string;
  priority: string;
  risks_json: string;
  assumptions_json: string;
  success_metrics_json: string;
  missing_information_json: string;
  evidence_status: StrategyEvidenceStatus;
  source_refs_json: string;
  model: string;
  created_at: string;
};

type RunRow = {
  id: string;
  conversation_id: string;
  assistant_message_id: string;
  status: MemoryExtractionRun['status'];
  error: string | null;
  created_at: string;
  updated_at: string;
};

type DatasetRowRecord = {
  document_id: string;
  name: string;
  file_type: string;
  sheet_name: string;
  row_count: number;
  columns_json: string;
  created_at: string;
  updated_at: string;
};

function parseJson<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function toDocument(row: DocumentRow): DocumentRecord {
  return {
    id: row.id,
    relativePath: row.relative_path,
    name: row.name,
    fileType: row.file_type,
    sourceType: row.source_type ?? 'file',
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

function toDataset(row: DatasetRowRecord): DatasetRecord {
  return {
    documentId: row.document_id,
    name: row.name,
    fileType: row.file_type,
    sheetName: row.sheet_name,
    rowCount: row.row_count,
    columns: parseJson<DatasetColumn[]>(row.columns_json, []),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function toProfile(row: ProfileRow): BusinessProfileRecord {
  return {
    id: row.id,
    data: parseJson<Record<string, unknown>>(row.data_json, {}),
    updatedAt: row.updated_at,
    version: row.version
  };
}

function toMemory(row: MemoryRow): BusinessMemoryRecord {
  return {
    id: row.id,
    category: row.category,
    memoryType: row.memory_type,
    statement: row.statement,
    normalizedStatement: row.normalized_statement,
    status: row.status,
    confidence: row.confidence,
    sourceConversationId: row.source_conversation_id,
    sourceMessageIds: parseJson<string[]>(row.source_message_ids_json, []),
    evidence: parseJson<unknown[]>(row.evidence_json, []),
    supersedesId: row.supersedes_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version
  };
}

function toStrategy(row: StrategyRow): BusinessStrategyRecord {
  return {
    id: row.id,
    category: row.category,
    title: row.title,
    problemOpportunity: row.problem_opportunity,
    evidence: parseJson<unknown[]>(row.evidence_json, []),
    reasoning: row.reasoning,
    actions: parseJson<unknown[]>(row.actions_json, []),
    expectedOutcome: row.expected_outcome,
    priority: row.priority,
    risks: parseJson<unknown[]>(row.risks_json, []),
    assumptions: parseJson<unknown[]>(row.assumptions_json, []),
    successMetrics: parseJson<unknown[]>(row.success_metrics_json, []),
    missingInformation: parseJson<string[]>(row.missing_information_json, []),
    evidenceStatus: row.evidence_status,
    sourceRefs: parseJson<unknown[]>(row.source_refs_json, []),
    model: row.model,
    createdAt: row.created_at
  };
}

function toRun(row: RunRow): MemoryExtractionRun {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    assistantMessageId: row.assistant_message_id,
    status: row.status,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export class DocumentStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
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
        source_type TEXT NOT NULL DEFAULT 'file',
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

      CREATE TABLE IF NOT EXISTS business_profile (
        id TEXT PRIMARY KEY,
        data_json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        version INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS business_memory (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        memory_type TEXT NOT NULL,
        statement TEXT NOT NULL,
        normalized_statement TEXT NOT NULL,
        status TEXT NOT NULL,
        confidence REAL NOT NULL,
        source_conversation_id TEXT NOT NULL,
        source_message_ids_json TEXT NOT NULL,
        evidence_json TEXT NOT NULL,
        supersedes_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        version INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_memory_status ON business_memory(status, category);

      CREATE TABLE IF NOT EXISTS business_strategies (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        problem_opportunity TEXT NOT NULL,
        evidence_json TEXT NOT NULL,
        reasoning TEXT NOT NULL,
        actions_json TEXT NOT NULL,
        expected_outcome TEXT NOT NULL,
        priority TEXT NOT NULL,
        risks_json TEXT NOT NULL,
        assumptions_json TEXT NOT NULL,
        success_metrics_json TEXT NOT NULL,
        missing_information_json TEXT NOT NULL DEFAULT '[]',
        evidence_status TEXT NOT NULL,
        source_refs_json TEXT NOT NULL,
        model TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_strategies_category ON business_strategies(category, created_at);

      CREATE TABLE IF NOT EXISTS memory_extraction_runs (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        assistant_message_id TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL,
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS datasets (
        document_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        file_type TEXT NOT NULL,
        sheet_name TEXT NOT NULL,
        row_count INTEGER NOT NULL,
        columns_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS dataset_rows (
        document_id TEXT NOT NULL,
        row_index INTEGER NOT NULL,
        data_json TEXT NOT NULL,
        PRIMARY KEY (document_id, row_index),
        FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_dataset_rows_document ON dataset_rows(document_id, row_index);
    `);

    const documentColumns = this.db.prepare('PRAGMA table_info(documents)').all() as Array<{ name: string }>;
    if (!documentColumns.some((column) => column.name === 'source_type')) {
      this.db.exec(`ALTER TABLE documents ADD COLUMN source_type TEXT NOT NULL DEFAULT 'file'`);
    }
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_documents_source_type ON documents(source_type)');

    const strategyColumns = this.db.prepare('PRAGMA table_info(business_strategies)').all() as Array<{ name: string }>;
    if (!strategyColumns.some((column) => column.name === 'missing_information_json')) {
      this.db.exec(`ALTER TABLE business_strategies ADD COLUMN missing_information_json TEXT NOT NULL DEFAULT '[]'`);
    }
  }

  getDocument(id: string): DocumentRecord | null {
    const row = this.db.prepare('SELECT * FROM documents WHERE id = ?').get(id) as DocumentRow | undefined;
    return row ? toDocument(row) : null;
  }

  getDocumentByPath(relativePath: string): DocumentRecord | null {
    const row = this.db.prepare('SELECT * FROM documents WHERE relative_path = ?').get(relativePath) as DocumentRow | undefined;
    return row ? toDocument(row) : null;
  }

  getDocumentByChecksum(checksum: string): DocumentRecord | null {
    const row = this.db.prepare(
      `SELECT * FROM documents WHERE checksum = ? AND source_type = 'file' AND status != 'deleted' ORDER BY name LIMIT 1`
    ).get(checksum) as DocumentRow | undefined;
    return row ? toDocument(row) : null;
  }

  listDocuments(): DocumentRecord[] {
    const rows = this.db.prepare('SELECT * FROM documents ORDER BY name').all() as DocumentRow[];
    return rows.map(toDocument);
  }

  listFileDocuments(): DocumentRecord[] {
    const rows = this.db.prepare(
      `SELECT * FROM documents WHERE source_type = 'file' ORDER BY name`
    ).all() as DocumentRow[];
    return rows.map(toDocument);
  }

  saveDocument(record: DocumentRecord): void {
    this.db.prepare(`
      INSERT INTO documents (id, relative_path, name, file_type, source_type, checksum, size, status, chunk_count, error, discovered_at, indexed_at, updated_at)
      VALUES (@id, @relativePath, @name, @fileType, @sourceType, @checksum, @size, @status, @chunkCount, @error, @discoveredAt, @indexedAt, @updatedAt)
      ON CONFLICT(id) DO UPDATE SET
        relative_path = excluded.relative_path,
        name = excluded.name,
        file_type = excluded.file_type,
        source_type = excluded.source_type,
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
      sourceType: record.sourceType ?? 'file',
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

  saveDataset(record: DatasetRecord): void {
    this.db.prepare(`
      INSERT INTO datasets (document_id, name, file_type, sheet_name, row_count, columns_json, created_at, updated_at)
      VALUES (@document_id, @name, @file_type, @sheet_name, @row_count, @columns_json, @created_at, @updated_at)
      ON CONFLICT(document_id) DO UPDATE SET
        name = excluded.name,
        file_type = excluded.file_type,
        sheet_name = excluded.sheet_name,
        row_count = excluded.row_count,
        columns_json = excluded.columns_json,
        updated_at = excluded.updated_at
    `).run({
      document_id: record.documentId,
      name: record.name,
      file_type: record.fileType,
      sheet_name: record.sheetName,
      row_count: record.rowCount,
      columns_json: JSON.stringify(record.columns),
      created_at: record.createdAt,
      updated_at: record.updatedAt
    });
  }

  replaceDatasetRows(documentId: string, rows: DatasetRow[]): void {
    const insert = this.db.prepare(
      'INSERT INTO dataset_rows (document_id, row_index, data_json) VALUES (?, ?, ?)'
    );
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM dataset_rows WHERE document_id = ?').run(documentId);
      rows.forEach((row, index) => insert.run(documentId, index, JSON.stringify(row)));
    })();
    this.db.prepare('UPDATE datasets SET row_count = ?, updated_at = ? WHERE document_id = ?')
      .run(rows.length, new Date().toISOString(), documentId);
  }

  getDataset(documentId: string): DatasetRecord | null {
    const row = this.db.prepare('SELECT * FROM datasets WHERE document_id = ?').get(documentId) as DatasetRowRecord | undefined;
    return row ? toDataset(row) : null;
  }

  listDatasets(): DatasetRecord[] {
    const rows = this.db.prepare('SELECT * FROM datasets ORDER BY name, document_id').all() as DatasetRowRecord[];
    return rows.map(toDataset);
  }

  getDatasetRows(documentId: string): DatasetRow[] {
    const rows = this.db.prepare(
      'SELECT data_json FROM dataset_rows WHERE document_id = ? ORDER BY row_index'
    ).all(documentId) as Array<{ data_json: string }>;
    return rows.map((row) => parseJson<DatasetRow>(row.data_json, {}));
  }

  deleteDataset(documentId: string): void {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM dataset_rows WHERE document_id = ?').run(documentId);
      this.db.prepare('DELETE FROM datasets WHERE document_id = ?').run(documentId);
    })();
  }

  getSettings(): AppSettings {
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as Array<{ key: string; value: string }>;
    const raw: Record<string, unknown> = {};
    for (const row of rows) {
      raw[row.key] = parseJson<unknown>(row.value, row.value);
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

  getBusinessProfile(): BusinessProfileRecord | null {
    const row = this.db.prepare(`SELECT * FROM business_profile WHERE id = 'default'`).get() as ProfileRow | undefined;
    return row ? toProfile(row) : null;
  }

  saveBusinessProfile(data: Record<string, unknown>): BusinessProfileRecord {
    const current = this.getBusinessProfile();
    const version = (current?.version ?? 0) + 1;
    const updatedAt = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO business_profile (id, data_json, updated_at, version)
      VALUES ('default', ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        data_json = excluded.data_json,
        updated_at = excluded.updated_at,
        version = excluded.version
    `).run(JSON.stringify(data), updatedAt, version);
    return { id: 'default', data, updatedAt, version };
  }

  clearBusinessProfile(): void {
    this.db.prepare(`DELETE FROM business_profile WHERE id = 'default'`).run();
  }

  listMemories(filter: { status?: MemoryStatus; category?: string } = {}): BusinessMemoryRecord[] {
    const clauses: string[] = [];
    const values: unknown[] = [];
    if (filter.status) {
      clauses.push('status = ?');
      values.push(filter.status);
    }
    if (filter.category) {
      clauses.push('category = ?');
      values.push(filter.category);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db.prepare(
      `SELECT * FROM business_memory ${where} ORDER BY updated_at DESC`
    ).all(...values) as MemoryRow[];
    return rows.map(toMemory);
  }

  getMemory(id: string): BusinessMemoryRecord | null {
    const row = this.db.prepare('SELECT * FROM business_memory WHERE id = ?').get(id) as MemoryRow | undefined;
    return row ? toMemory(row) : null;
  }

  findMemoryByNormalizedStatement(normalizedStatement: string): BusinessMemoryRecord | null {
    const row = this.db.prepare(
      `SELECT * FROM business_memory WHERE normalized_statement = ? AND status != 'deleted' ORDER BY updated_at DESC LIMIT 1`
    ).get(normalizedStatement) as MemoryRow | undefined;
    return row ? toMemory(row) : null;
  }

  saveMemory(record: BusinessMemoryRecord): BusinessMemoryRecord {
    this.db.prepare(`
      INSERT INTO business_memory (
        id, category, memory_type, statement, normalized_statement, status, confidence,
        source_conversation_id, source_message_ids_json, evidence_json, supersedes_id,
        created_at, updated_at, version
      ) VALUES (
        @id, @category, @memoryType, @statement, @normalizedStatement, @status, @confidence,
        @sourceConversationId, @sourceMessageIdsJson, @evidenceJson, @supersedesId,
        @createdAt, @updatedAt, @version
      )
      ON CONFLICT(id) DO UPDATE SET
        category = excluded.category,
        memory_type = excluded.memory_type,
        statement = excluded.statement,
        normalized_statement = excluded.normalized_statement,
        status = excluded.status,
        confidence = excluded.confidence,
        source_conversation_id = excluded.source_conversation_id,
        source_message_ids_json = excluded.source_message_ids_json,
        evidence_json = excluded.evidence_json,
        supersedes_id = excluded.supersedes_id,
        updated_at = excluded.updated_at,
        version = excluded.version
    `).run({
      id: record.id,
      category: record.category,
      memoryType: record.memoryType,
      statement: record.statement,
      normalizedStatement: record.normalizedStatement,
      status: record.status,
      confidence: record.confidence,
      sourceConversationId: record.sourceConversationId,
      sourceMessageIdsJson: JSON.stringify(record.sourceMessageIds),
      evidenceJson: JSON.stringify(record.evidence),
      supersedesId: record.supersedesId,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      version: record.version
    });
    return record;
  }

  deleteMemory(id: string): void {
    this.db.prepare('DELETE FROM business_memory WHERE id = ?').run(id);
  }

  listStrategies(filter: { category?: string; limit?: number } = {}): BusinessStrategyRecord[] {
    const clauses: string[] = [];
    const values: unknown[] = [];
    if (filter.category) {
      clauses.push('category = ?');
      values.push(filter.category);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
    const rows = this.db.prepare(
      `SELECT * FROM business_strategies ${where} ORDER BY created_at DESC LIMIT ${limit}`
    ).all(...values) as StrategyRow[];
    return rows.map(toStrategy);
  }

  getStrategy(id: string): BusinessStrategyRecord | null {
    const row = this.db.prepare('SELECT * FROM business_strategies WHERE id = ?').get(id) as StrategyRow | undefined;
    return row ? toStrategy(row) : null;
  }

  saveStrategy(record: BusinessStrategyRecord): BusinessStrategyRecord {
    this.db.prepare(`
      INSERT INTO business_strategies (
        id, category, title, problem_opportunity, evidence_json, reasoning, actions_json,
        expected_outcome, priority, risks_json, assumptions_json, success_metrics_json,
        missing_information_json, evidence_status, source_refs_json, model, created_at
      ) VALUES (
        @id, @category, @title, @problemOpportunity, @evidenceJson, @reasoning, @actionsJson,
        @expectedOutcome, @priority, @risksJson, @assumptionsJson, @successMetricsJson,
        @missingInformationJson, @evidenceStatus, @sourceRefsJson, @model, @createdAt
      )
      ON CONFLICT(id) DO UPDATE SET
        category = excluded.category,
        title = excluded.title,
        problem_opportunity = excluded.problem_opportunity,
        evidence_json = excluded.evidence_json,
        reasoning = excluded.reasoning,
        actions_json = excluded.actions_json,
        expected_outcome = excluded.expected_outcome,
        priority = excluded.priority,
        risks_json = excluded.risks_json,
        assumptions_json = excluded.assumptions_json,
        success_metrics_json = excluded.success_metrics_json,
        missing_information_json = excluded.missing_information_json,
        evidence_status = excluded.evidence_status,
        source_refs_json = excluded.source_refs_json,
        model = excluded.model
    `).run({
      id: record.id,
      category: record.category,
      title: record.title,
      problemOpportunity: record.problemOpportunity,
      evidenceJson: JSON.stringify(record.evidence),
      reasoning: record.reasoning,
      actionsJson: JSON.stringify(record.actions),
      expectedOutcome: record.expectedOutcome,
      priority: record.priority,
      risksJson: JSON.stringify(record.risks),
      assumptionsJson: JSON.stringify(record.assumptions),
      successMetricsJson: JSON.stringify(record.successMetrics),
      missingInformationJson: JSON.stringify(record.missingInformation),
      evidenceStatus: record.evidenceStatus,
      sourceRefsJson: JSON.stringify(record.sourceRefs),
      model: record.model,
      createdAt: record.createdAt
    });
    return record;
  }

  deleteStrategy(id: string): void {
    this.db.prepare('DELETE FROM business_strategies WHERE id = ?').run(id);
  }

  getMemoryRunByAssistantMessage(assistantMessageId: string): MemoryExtractionRun | null {
    const row = this.db.prepare(
      'SELECT * FROM memory_extraction_runs WHERE assistant_message_id = ?'
    ).get(assistantMessageId) as RunRow | undefined;
    return row ? toRun(row) : null;
  }

  saveMemoryRun(record: MemoryExtractionRun): MemoryExtractionRun {
    this.db.prepare(`
      INSERT INTO memory_extraction_runs (
        id, conversation_id, assistant_message_id, status, error, created_at, updated_at
      ) VALUES (
        @id, @conversationId, @assistantMessageId, @status, @error, @createdAt, @updatedAt
      )
      ON CONFLICT(assistant_message_id) DO UPDATE SET
        status = excluded.status,
        error = excluded.error,
        updated_at = excluded.updated_at
    `).run({
      id: record.id,
      conversationId: record.conversationId,
      assistantMessageId: record.assistantMessageId,
      status: record.status,
      error: record.error,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt
    });
    return record;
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
