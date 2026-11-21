import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

describe('better-sqlite3 native binding', () => {
  it('creates, writes and reads an in-memory database', () => {
    const db = new Database(':memory:');
    try {
      db.exec('CREATE TABLE probe (id TEXT PRIMARY KEY, value TEXT NOT NULL)');
      db.prepare('INSERT INTO probe (id, value) VALUES (?, ?)').run('one', 'verified');
      const row = db.prepare('SELECT value FROM probe WHERE id = ?').get('one') as { value: string };

      expect(row.value).toBe('verified');
    } finally {
      db.close();
    }
  });
});
