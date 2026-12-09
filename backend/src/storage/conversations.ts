import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';

export type ConversationMessage = {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  sources: unknown[];
  createdAt: string;
};

export type ConversationSession = {
  id: string;
  datasetId: string | null;
  createdAt: string;
  updatedAt: string;
};

type MessageRow = {
  id: string;
  session_id: string;
  role: 'user' | 'assistant';
  content: string;
  sources_json: string;
  created_at: string;
};

type SessionRow = {
  id: string;
  dataset_id: string | null;
  created_at: string;
  updated_at: string;
};

function toMessage(row: MessageRow): ConversationMessage {
  return {
    id: row.id,
    sessionId: row.session_id,
    role: row.role,
    content: row.content,
    sources: JSON.parse(row.sources_json) as unknown[],
    createdAt: row.created_at
  };
}

export class ConversationStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.initialize();
  }

  private initialize(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        dataset_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        sources_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, created_at);
    `);
    const cols = this.db.prepare("PRAGMA table_info(sessions)").all() as Array<{name:string}>;
    if (!cols.some(c => c.name === 'dataset_id')) {
      this.db.exec("ALTER TABLE sessions ADD COLUMN dataset_id TEXT");
    }
  }

  getSession(sessionId: string): ConversationSession | undefined {
    const row = this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId) as SessionRow | undefined;
    return row ? { id: row.id, datasetId: row.dataset_id ?? null, createdAt: row.created_at, updatedAt: row.updated_at } : undefined;
  }

  ensureSession(sessionId?: string, datasetId?: string | null): ConversationSession {
    const id = sessionId ?? randomUUID();
    const existing = this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as SessionRow | undefined;
    if (existing) {
      if (datasetId && !existing.dataset_id) {
        this.db.prepare('UPDATE sessions SET dataset_id = ? WHERE id = ?').run(datasetId, id);
        existing.dataset_id = datasetId;
      }
      return { id: existing.id, datasetId: existing.dataset_id ?? null, createdAt: existing.created_at, updatedAt: existing.updated_at };
    }

    const timestamp = new Date().toISOString();
    this.db.prepare('INSERT INTO sessions (id, dataset_id, created_at, updated_at) VALUES (?, ?, ?, ?)').run(id, datasetId ?? null, timestamp, timestamp);
    return { id, createdAt: timestamp, updatedAt: timestamp, datasetId: datasetId ?? null };
  }

  listSessions(): ConversationSession[] {
    const rows = this.db.prepare('SELECT * FROM sessions ORDER BY updated_at DESC').all() as SessionRow[];
    return rows.map((row) => ({ id: row.id, datasetId: row.dataset_id ?? null, createdAt: row.created_at, updatedAt: row.updated_at }));
  }

  deleteSession(sessionId: string): void {
    this.db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
  }

  clearAll(): void {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM messages').run();
      this.db.prepare('DELETE FROM sessions').run();
    })();
  }

  invalidateForDatasetReplacement(activeDatasetId: string): void {
    this.db.transaction(() => {
      // Remove messages from all sessions; keep session records so stale conversation IDs are rejected explicitly.
      this.db.prepare('DELETE FROM messages').run();
      // Mark sessions tied to a different dataset as stale by keeping their dataset_id as-is.
      // Sessions with null dataset_id are also stale after a dataset becomes active.
      this.db.prepare("UPDATE sessions SET dataset_id = CASE WHEN dataset_id IS NULL THEN '__stale__' WHEN dataset_id <> ? THEN dataset_id ELSE dataset_id END, updated_at = ?")
        .run(activeDatasetId, new Date().toISOString());
      // Delete sessions that already belong to active dataset? They can continue, but messages were cleared; better clear them too to avoid confusing empty history.
      this.db.prepare('DELETE FROM sessions WHERE dataset_id = ?').run(activeDatasetId);
    })();
  }

  clearByDataset(datasetId: string): void {
    this.db.transaction(() => {
      this.db.prepare(`DELETE FROM messages WHERE session_id IN (SELECT id FROM sessions WHERE dataset_id = ?)`).run(datasetId);
      this.db.prepare('DELETE FROM sessions WHERE dataset_id = ?').run(datasetId);
    })();
  }

  getMessages(sessionId: string): ConversationMessage[] {
    const rows = this.db.prepare('SELECT * FROM messages WHERE session_id = ? ORDER BY created_at, rowid').all(sessionId) as MessageRow[];
    return rows.map(toMessage);
  }

  appendMessage(sessionId: string, role: 'user' | 'assistant', content: string, sources: unknown[] = []): ConversationMessage {
    const timestamp = new Date().toISOString();
    const message: ConversationMessage = {
      id: randomUUID(),
      sessionId,
      role,
      content,
      sources,
      createdAt: timestamp
    };

    this.db.transaction(() => {
      this.db.prepare(`
        INSERT INTO messages (id, session_id, role, content, sources_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(message.id, sessionId, role, content, JSON.stringify(sources), timestamp);
      this.db.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?').run(timestamp, sessionId);
    })();

    return message;
  }

  close(): void {
    this.db.close();
  }
}
