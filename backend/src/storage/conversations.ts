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
  }

  ensureSession(sessionId?: string): ConversationSession {
    const id = sessionId ?? randomUUID();
    const existing = this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as SessionRow | undefined;
    if (existing) {
      return { id: existing.id, createdAt: existing.created_at, updatedAt: existing.updated_at };
    }

    const timestamp = new Date().toISOString();
    this.db.prepare('INSERT INTO sessions (id, created_at, updated_at) VALUES (?, ?, ?)').run(id, timestamp, timestamp);
    return { id, createdAt: timestamp, updatedAt: timestamp };
  }

  listSessions(): ConversationSession[] {
    const rows = this.db.prepare('SELECT * FROM sessions ORDER BY updated_at DESC').all() as SessionRow[];
    return rows.map((row) => ({ id: row.id, createdAt: row.created_at, updatedAt: row.updated_at }));
  }

  deleteSession(sessionId: string): void {
    this.db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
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
