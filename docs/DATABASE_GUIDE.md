# Database Guide (implemented)

This document covers both SQLite databases in the running app: schemas, relationships, every operation, and how they interact with the filesystem and Pinecone. Source files are the authority: `ai/src/storage/database.ts` and `backend/src/storage/conversations.ts`.

---

## 1. Overview

| Database | File | Owner | Written by | Purpose |
| --- | --- | --- | --- | --- |
| Ingestion DB | `storage/ingestion.sqlite` | AI Engine (`DocumentStore`) | `ai/src/ingestion/pipeline.ts` | Document lifecycle, checksums, statuses, errors, chunk metadata and **full chunk text**. |
| Conversation DB | `storage/conversations.sqlite` | Backend (`ConversationStore`) | `backend/src/routes/chat.ts`, `backend/src/routes/conversations.ts` | Chat sessions, messages and attached source references. |

Both use `better-sqlite3`, are created lazily at service startup, and are opened in **WAL** journal mode. Paths come from each service's `STORAGE_DB_PATH` config, resolved to the workspace root in `config.ts`. The `storage/` directory is created with `mkdirSync(..., { recursive: true })` if absent.

These are independent databases: the backend never opens the ingestion DB, and the AI Engine never opens the conversation DB. There is no foreign key across them; the link between a message's sources and a document is the `documentId`/`chunkId` string embedded in `sources_json`.

---

## 2. Ingestion DB schema (`ai/src/storage/database.ts`)

### 2.1 Tables

```sql
CREATE TABLE documents (
  id             TEXT PRIMARY KEY,
  relative_path  TEXT NOT NULL UNIQUE,
  name           TEXT NOT NULL,
  file_type      TEXT NOT NULL,
  source_type    TEXT NOT NULL DEFAULT 'file', -- file | business_profile | business_memory
  checksum       TEXT NOT NULL,
  size           INTEGER NOT NULL,
  status         TEXT NOT NULL,       -- DocumentStatus
  chunk_count    INTEGER NOT NULL DEFAULT 0,
  error          TEXT,
  discovered_at  TEXT NOT NULL,
  indexed_at     TEXT,
  updated_at     TEXT NOT NULL
);

CREATE TABLE chunks (
  chunk_id       TEXT PRIMARY KEY,
  document_id    TEXT NOT NULL,
  chunk_index    INTEGER NOT NULL,
  page_number    INTEGER,             -- NULL when the parser has no page concept
  text           TEXT NOT NULL,       -- full chunk text
  excerpt        TEXT NOT NULL,       -- first 600 chars, mirrors Pinecone metadata
  checksum       TEXT NOT NULL,
  embedding_model TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
);

CREATE INDEX idx_chunks_document ON chunks(document_id, chunk_index);
```

Pragmas: `journal_mode = WAL` and `foreign_keys = ON`, so the `ON DELETE CASCADE` is enforced for `chunks`.

`source_type` distinguishes uploaded files from virtual knowledge. The business profile is stored as the virtual document `business-profile`; each indexed active memory is stored as a `business_memory` document. Full document sync only discovers/deletes rows with `source_type = 'file'`, so virtual knowledge survives a file sync. Listing, detail and delete routes for documents also filter to files.

Additional tables in the same DB:

```sql
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE business_profile (
  id TEXT PRIMARY KEY,
  data_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL
);

CREATE TABLE business_memory (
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

CREATE TABLE business_strategies (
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

CREATE TABLE memory_extraction_runs (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  assistant_message_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE datasets (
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

CREATE TABLE dataset_rows (
  document_id TEXT NOT NULL,
  row_index INTEGER NOT NULL,
  data_json TEXT NOT NULL,
  PRIMARY KEY (document_id, row_index),
  FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
);

CREATE INDEX idx_dataset_rows_document ON dataset_rows(document_id, row_index);
```

`datasets` stores the typed column schema and metadata for the first non-empty sheet of each CSV/XLSX; `dataset_rows` stores one JSON object per row, ordered by `row_index`. Both cascade from the owning document, so deleting a document removes its structured analytics data. The deterministic analytics engine reads only these tables.

Only `active` business memories are indexed into Pinecone. Candidate, conflict, rejected, superseded and deleted rows remain review history and are not retrievable. `memory_extraction_runs.assistant_message_id` is unique, making repeated analysis of the same assistant message idempotent.

### 2.2 Types in code

- `DocumentStatus = 'discovered' | 'processing' | 'indexed' | 'failed' | 'deleted'`.
- `DocumentRecord` (camelCase) maps to snake_case `DocumentRow` via `toDocument()`.
- `ChunkRecord` maps to `ChunkRow` via `toChunk()`.
- Timestamps are ISO-8601 strings from `new Date().toISOString()`.

### 2.3 Identifier derivation (in `ingestion/`)

- `documentId = createHash('sha256').update(relativePath).digest('hex')` — `ingestion/checksum.ts` `documentIdForPath()`.
- `checksum = sha256(file contents)` — `ingestion/checksum.ts` `sha256File()`.
- `chunkId = \`${documentId}:${chunkIndex}\`` — `chunking/recursive-splitter.ts` `chunkPages()`.

These IDs are deterministic, so re-syncing a file produces the same IDs and the pipeline can delete old vectors before upserting new ones.

### 2.4 `DocumentStore` operations

| Method | SQL behaviour | Notes |
| --- | --- | --- |
| `getDocument(id)` | `SELECT * FROM documents WHERE id = ?` | Returns `DocumentRecord` or `null`. |
| `getDocumentByPath(relativePath)` | `SELECT * FROM documents WHERE relative_path = ?` | Unique constraint guarantees one row. |
| `listDocuments()` | `SELECT * FROM documents ORDER BY name` | Includes virtual knowledge; used where business-aware behaviour needs all indexed sources. |
| `listFileDocuments()` | `SELECT * FROM documents WHERE source_type = 'file' ORDER BY name` | Used by document routes, health (`indexedDocuments`), summarisation, multi-doc selection and full sync. |
| `getDocumentByChecksum(checksum)` | Checksum lookup restricted to `source_type = 'file'` | Backs duplicate-upload detection. |
| `saveDocument(record)` | `INSERT … ON CONFLICT(id) DO UPDATE SET …` | Upsert; `discovered_at` is intentionally **not** updated on conflict (the pipeline preserves it explicitly). Profile and memory indexing use the same method. |
| `get/save/clearBusinessProfile()` | Single-row `business_profile` operations | Profile data is merged by the route before saving. |
| `list/get/saveMemory()` | `business_memory` CRUD with status/category filters | Statements are normalized for exact dedupe. |
| `list/get/save/deleteStrategy()` | `business_strategies` CRUD | `missing_information_json` persists the insufficient-evidence list. |
| `get/saveMemoryRun()` | `memory_extraction_runs` upsert by assistant message | Idempotency guard for asynchronous analysis. |
| `getChunks(documentId)` | `SELECT * FROM chunks WHERE document_id = ? ORDER BY chunk_index` | Used by summarization and `findReferenceChunk`. |
| `getChunksByIds(ids)` | `SELECT * FROM chunks WHERE chunk_id IN (?,…)` | Dynamic placeholders; returns `[]` for empty input. Used by `retriever.ts` to hydrate full text. |
| `replaceChunks(chunks)` | Transaction: `DELETE FROM chunks WHERE document_id = ?` then insert all rows | Assumes all chunks belong to one document (uses `chunks[0].documentId`). No-op for empty input. |
| `deleteChunks(documentId)` | `DELETE FROM chunks WHERE document_id = ?` | Used on delete/soft-delete. |
| `deleteDocument(id)` | Transaction: delete chunks then delete document | Hard delete; not used by the normal lifecycle (routes use soft delete). `datasets`/`dataset_rows` cascade with the document. |
| `saveDataset(record)` | Upsert `datasets` by `document_id` | Writes metadata and the typed column schema after parsing. |
| `replaceDatasetRows(documentId, rows)` | Transaction: delete existing rows then insert numbered JSON rows | Refreshes rows on re-index/backfill and updates `row_count`. |
| `getDataset(id)`, `listDatasets()` | Select dataset metadata | `listDatasets()` is used by the analytics dashboard and planner. |
| `getDatasetRows(id)` | `SELECT data_json … ORDER BY row_index` | Hydrates rows for deterministic query execution. |
| `deleteDataset(id)` | Delete rows then metadata | Called on document delete; rows also cascade. |
| `close()` | `db.close()` | Called by `closeRuntime()` on SIGINT/SIGTERM. |

### 2.5 Document status lifecycle

```
(new file)  ──► processing ──► indexed
                   │
                   └────────► failed      (error message stored)
(indexed, checksum unchanged) ──► unchanged (skipped, stays indexed)
(file removed / explicit DELETE) ──► deleted (soft; chunks removed, vectors removed)
(deleted file reappears) ──► processing ──► indexed (discoveredAt preserved)
```

`syncDocuments()` in `ai/src/ingestion/pipeline.ts` decides transitions by comparing the discovered SHA-256 to `documents.checksum` and the current `status`. `deleteDocument()` (exported from the same file) performs the explicit soft delete.

---

## 3. Conversation DB schema (`backend/src/storage/conversations.ts`)

### 3.1 Tables

```sql
CREATE TABLE sessions (
  id         TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE messages (
  id           TEXT PRIMARY KEY,
  session_id   TEXT NOT NULL,
  role         TEXT NOT NULL,        -- 'user' | 'assistant'
  content      TEXT NOT NULL,
  sources_json TEXT NOT NULL DEFAULT '[]',
  created_at   TEXT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);

CREATE INDEX idx_messages_session ON messages(session_id, created_at);
```

Pragmas: `journal_mode = WAL`. **Note: this constructor does not execute `PRAGMA foreign_keys = ON`, so the declared `ON DELETE CASCADE` is not enforced by SQLite. `deleteSession()` deletes only the `sessions` row; its messages remain as orphan rows in the file.** The chat flow never deletes sessions in normal use, so this does not affect answers, but it is relevant if you inspect or vacuum the DB.

### 3.2 Types in code

- `ConversationSession` (`id`, `createdAt`, `updatedAt`) ↔ `SessionRow`.
- `ConversationMessage` (`id`, `sessionId`, `role`, `content`, `sources: unknown[]`, `createdAt`) ↔ `MessageRow`.
- `toMessage()` parses `sources_json` with `JSON.parse`.

### 3.3 `ConversationStore` operations

| Method | SQL behaviour | Notes |
| --- | --- | --- |
| `ensureSession(sessionId?)` | `SELECT` by id; if absent `INSERT` with `randomUUID()` | Reuses an existing session; validates the ID format earlier in the chat Zod schema. |
| `listSessions()` | `SELECT * FROM sessions ORDER BY updated_at DESC` | Backs `GET /api/conversations`. |
| `deleteSession(sessionId)` | `DELETE FROM sessions WHERE id = ?` | No cascade (see above). |
| `getMessages(sessionId)` | `SELECT * FROM messages WHERE session_id = ? ORDER BY created_at, rowid` | `rowid` breaks ties when timestamps collide in the same millisecond. |
| `appendMessage(sessionId, role, content, sources)` | Transaction: `INSERT` message + `UPDATE sessions SET updated_at = ?` | Called for the user turn before upstream work and for the assistant turn after a successful stream. |
| `close()` | `db.close()` | Called on backend shutdown. |

### 3.4 How chat uses it (`backend/src/routes/chat.ts`)

```
POST /api/chat
  → ensureSession(conversationId)          // session created if absent
  → getMessages(session.id)                // history for the AI Engine
  → appendMessage(session.id, 'user', …)   // persisted immediately
  → stream upstream
  → appendMessage(session.id, 'assistant', answer, sources)  // only if completion had a string answer
```

If the request supplies a `history` array, the backend uses it instead of the stored messages for that one call (`parsed.data.history ?? history`), but it still persists the user and assistant turns. The frontend does not send `history`, so stored history is normally used.

---

## 4. Cross-store consistency

No database transaction spans SQLite and Pinecone. Ordering in `ingestFile()` provides practical consistency:

1. Save record as `processing`.
2. Parse, clean, chunk, embed.
3. `vectorStore.deleteDocument(file.id)` — remove stale vectors.
4. `vectorStore.upsert(...)` — write new vectors.
5. `vectorStore.existingIds(...)` with 10 retries × 300 ms — verify Pinecone eventual consistency.
6. `replaceChunks(...)` — commit full text locally.
7. Save record as `indexed`.

If a crash happens between steps 3 and 7, the record is `processing` or `failed` while some vectors exist. The next full sync sees `status !== 'indexed'` and re-runs the whole file, whose unconditional delete-then-upsert repairs the state.

`retriever.ts` also guards against stale vectors: every Pinecone candidate must have a matching row in `chunks`; otherwise it is discarded. This means a vector whose SQLite row is missing can never be cited.

---

## 5. Interaction with the RAG pipeline

- `retriever.ts` → `getChunksByIds(ids)` to attach `metadata.fullText` to retrieval results. Generation and grounding use this full text, not the Pinecone `excerpt`.
- `orchestrator.ts` `findReferenceChunk()` → `listDocuments()` and `getChunks(document.id)` to resolve "the second item" from local text.
- `summarization/map-reduce.ts` → `getDocument(documentId)` and `getChunks(documentId)`; it also calls `vectorStore.existingIds()` to confirm all chunk vectors exist.
- `analysis/multi-document.ts` and `health.ts` → `listDocuments()` to select indexed targets / count documents.
- `ingestion/pipeline.ts` → all write methods.

---

## 6. Inspecting the databases locally

With `sqlite3` installed:

```sh
sqlite3 storage/ingestion.sqlite '.schema'
sqlite3 storage/ingestion.sqlite "SELECT id, name, status, chunk_count, error FROM documents;"
sqlite3 storage/ingestion.sqlite "SELECT chunk_id, page_number, length(text) FROM chunks ORDER BY chunk_index LIMIT 10;"

sqlite3 storage/conversations.sqlite ".schema"
sqlite3 storage/conversations.sqlite "SELECT id, created_at, updated_at FROM sessions ORDER BY updated_at DESC;"
sqlite3 storage/conversations.sqlite "SELECT role, substr(content,1,80), sources_json FROM messages WHERE session_id = '<id>' ORDER BY created_at, rowid;"
```

WAL mode means the `-wal` and `-shm` sidecar files are part of the live database; do not delete them while a service is running. Graceful shutdown (`SIGINT`/`SIGTERM`) closes each store cleanly.

---

## 7. Design notes, limitations and alternatives

- **Why two databases?** Service isolation: the AI Engine owns document lifecycle; the backend owns conversations. Neither service needs the other's tables.
- **Why WAL?** Concurrent readers (health checks, status polling) do not block the writer during ingestion or message appends.
- **Why soft delete for documents?** Keeps a lifecycle trail and prevents an immediately repeated sync from re-processing a file that was intentionally removed; a reappearing file is still re-ingested because the check requires `status === 'indexed'`.
- **Limitations:** single-process embedded DB; no migrations framework (`CREATE TABLE IF NOT EXISTS` only — schema changes require manual intervention); `sources_json` is opaque JSON, not a normalised table; conversation cascade is not enforced; `replaceChunks()` assumes a single document per call.
- **Alternatives:** Postgres with real foreign keys and JSONB columns would enable multi-service access and migrations; a vector database with integrated metadata would remove the cross-store consistency problem. For local, single-user development the current design is simpler and has no network dependency.
