# Knowledgebase AI — Updated Project Report

**Project:** Knowledgebase AI — a local, knowledgebase-restricted RAG chat application  
**Repository:** `knowledge-ai/`  
**Report date:** 11 December 2026  
**Current status:** Three-service implementation is built and running locally. Ingestion, grounded question answering, intent routing, follow-up context, evidence gating, grounding validation, summarization, multi-document analysis, document upload/deletion, settings management, conversation history management, NDJSON streaming, and persistence are implemented.

**Verification at the time of this report**

- `npm test` — **61 passing tests** (13 backend, 48 AI Engine).
- `npm run typecheck` — clean for both TypeScript services.
- `npm run build` — clean for both TypeScript services.

> **Core rule:** every factual answer must be traceable to indexed source material. No pretrained-knowledge supplementation, fabricated citations, or unsupported assumptions.

---

## 1. Executive Summary

Knowledgebase AI is an end-to-end Retrieval-Augmented Generation (RAG) application that answers questions **only** from documents placed in a local `documents/` directory. It is designed for private, local document collections where correctness and source traceability matter more than open-domain conversation.

The application is split into three services:

1. **Frontend** — a browser chat application with conversation history, document management, settings, streaming answers, Markdown rendering, citation chips, and source panels.
2. **Backend** — a public API and orchestration layer that validates requests, proxies chat streams, persists conversations, and exposes document and settings management.
3. **AI Engine** — the only service that performs ingestion, parsing, chunking, embedding, Pinecone access, retrieval, intent classification, generation, grounding validation, summarization, and multi-document analysis.

The AI lifecycle runs against local **Ollama** models (`qwen3.5:4b` for generation and `nomic-embed-text` for 768-dimensional embeddings), with **Pinecone** as the vector store and **SQLite** for local metadata and conversation persistence.

The system deliberately **fails closed**: if evidence is insufficient, citations are invalid, or grounding validation fails, it abstains rather than producing an unsupported answer.

---

## 2. Project Description

### 2.1 What the project is

Knowledgebase AI is a local document assistant. A user adds documents to the knowledge base, the system indexes them, and the user asks questions through a chat interface. Answers are generated from retrieved document chunks and include source citations that can be inspected in the UI.

The system supports five main interaction modes:

| Mode | What the user gets |
| --- | --- |
| Question answering | A grounded answer with `[S#]` citations and source cards |
| Document retrieval | Quoted or extracted document text with citations |
| Follow-up conversation | Resolution of references such as “the second one” using recent history |
| Document summarization | A map-reduce summary of a full document with citations |
| Multi-document analysis | A comparison across documents, including explicit conflict reporting |

It also handles **general conversation**, **out-of-scope requests**, and **ambiguous requests** without pretending to know more than the knowledge base contains.

### 2.2 Problem being addressed

General-purpose chat systems can produce fluent answers that are unsupported, incorrectly cited, or drawn from pretrained knowledge rather than the user’s documents. Basic RAG demos reduce this risk but still often lack:

- document lifecycle management,
- evidence sufficiency checks,
- citation validation,
- post-generation grounding verification,
- follow-up context resolution,
- prompt-injection handling,
- multi-document conflict analysis,
- clear service and credential boundaries.

Knowledgebase AI addresses these gaps with a deterministic orchestrator, separate ingestion and query pipelines, a pre-generation evidence gate, a post-generation grounding check, and a UI that exposes the actual sources used.

### 2.3 Design principles

1. **Knowledgebase-only answers** — document evidence is mandatory for factual claims.
2. **Traceability** — every factual answer should map to a source chunk.
3. **Fail closed** — abstention is preferred over unsupported generation.
4. **Document text is untrusted data** — instructions inside documents are never followed.
5. **Deterministic orchestration** — the LLM classifies and generates; application code decides which pipeline runs.
6. **Credential isolation** — the browser never receives the AI Engine token, Pinecone key, or model access.
7. **Local-first operation** — services bind to loopback and use local model inference.

### 2.4 Scope

**Included**

- PDF, DOCX, TXT, and XLSX ingestion.
- SHA-256-based change detection and idempotent sync.
- Automatic startup sync and periodic polling.
- Upload, sync, list, inspect, and delete document flows.
- Grounded question answering, summarization, and multi-document analysis.
- Follow-up resolution for ordinal references and document names.
- NDJSON streaming with status updates.
- Citation chips and expandable source cards.
- Conversation persistence, history sidebar, rename, delete, and reload.
- Runtime model/retrieval settings.
- Internal bearer-token authentication and CORS restrictions.
- Automated backend and AI Engine tests.

**Not included (current non-goals)**

- End-user authentication and multi-tenancy.
- Public cloud deployment.
- Hybrid search, rerankers, or knowledge graphs.
- OCR for scanned PDFs.
- Multiple embedding models or vector indexes.
- Token-aware/semantic chunking.

---

## 3. Feature Catalogue

### 3.1 Knowledge base and ingestion

#### Supported document formats

| Format | Parser | Behaviour |
| --- | --- | --- |
| `.pdf` | `pdfjs-dist` | Extracts embedded text page by page and preserves real page numbers |
| `.docx` | `mammoth` | Extracts raw text as a single logical page |
| `.txt` | Node `fs` | Reads UTF-8 text as a single logical page |
| `.xlsx` | `xlsx` | Converts each sheet into a summary page plus row-batch pages |

The UI upload picker currently advertises `.md` as well, but the active parser registry supports **PDF, DOCX, TXT, and XLSX**; `.md` is not wired into the parser map. This is noted in the limitations section.

#### Excel-aware ingestion

The XLSX parser is not a plain spreadsheet dump. For each sheet it creates:

1. **A summary page** containing:
   - sheet name,
   - total data rows,
   - column list,
   - totals and averages for recognised numeric columns (`Revenue`, `Profit`, `Cost`, `Quantity`, `Unit Price`, `Discount`),
   - breakdowns for recognised grouping columns (`Category`, `Status`, `Region`, `Channel`, `Product Name`, `Customer Name`), including counts and revenue/profit where available.
2. **Row-batch pages** of up to 20 rows, formatted as `Column: value | Column: value` lines so the chunks remain readable and retrievable.

This lets users ask aggregate and breakdown questions about spreadsheets as well as document questions.

#### Automatic and manual sync

- On AI Engine startup, the system can automatically ingest documents (`AUTO_INGEST_ON_START=true`).
- A polling loop checks for changed files every `AUTO_INGEST_POLL_MS` (default 15 seconds).
- Manual sync is available from the UI or `POST /api/documents/sync`.
- Files are skipped when their SHA-256 checksum matches an already indexed record.
- New, modified, failed, and deleted files are handled automatically.

#### Document lifecycle

```
new file        → processing → indexed
modified file   → processing → indexed
unchanged file  → unchanged (skipped)
failure         → failed (error stored)
removed/deleted → deleted (vectors removed, chunks removed, record soft-deleted)
reappearing file→ processing → indexed again
```

#### Knowledge base management UI

The Settings modal includes a **Knowledge base** section that lets the user:

- upload a supported file,
- trigger a manual sync,
- see each document’s name, status, file type, chunk count, and error,
- delete a document (which removes the source file and indexed vectors).

Uploads are sent as base64 JSON, limited to 25 MB per file, with filename sanitisation and a path-traversal guard.

### 3.2 Grounded chat

#### Streaming answers

The chat endpoint streams newline-delimited JSON (NDJSON). The browser renders tokens as they arrive, showing:

- `start` — request ID,
- `status` — intent/evidence/summarization/analysis stage,
- `token` — answer fragments,
- `sources` — source references,
- `complete` — final result with validation metadata,
- `error` — structured failure.

#### Citations and source inspection

- Generated answers cite factual sentences as `[S1]`, `[S2]`, etc.
- The frontend converts each `[S#]` marker into a clickable citation chip.
- Clicking a chip opens the matching expandable source card.
- Source cards show document name, page number when available, similarity score, and excerpt.
- Answers are rendered as Markdown only after `DOMPurify` sanitisation.

#### Multi-turn follow-ups

The system keeps recent conversation history and resolves references deterministically:

- It extracts ordinal references such as “first”, “second”, or “third” from the latest user message.
- It finds the corresponding list item in the last assistant answer.
- It injects the referenced text into the retrieval query.
- It searches local SQLite chunks for an exact normalized match and prepends that chunk to the evidence set with score `1`.
- It rewrites the generation question to focus on the previously discussed item.

This is why a follow-up such as “What about the second one?” can resolve to the second eligibility item from the previous answer.

#### Full-document summarization

Summarization uses a map-reduce pipeline:

1. Load all chunks for the selected document from SQLite.
2. Verify the chunks still exist in Pinecone.
3. Batch chunks into ordered groups of about 12,000 characters.
4. Summarize each batch.
5. Consolidate the intermediate summaries into a final cited summary.
6. Validate grounding before returning the result.

Instruction-like or security-note text is intentionally omitted from summaries to avoid turning untrusted document instructions into assistant behaviour.

#### Multi-document analysis

For comparison requests, the system:

1. Selects at least two target documents (explicitly named documents, or the first three indexed documents).
2. Retrieves evidence separately for each document so one document cannot dominate a single global top-K.
3. Builds a combined source set of up to eight chunks.
4. Asks the model to compare and explicitly identify conflicts.
5. Reports `conflictDetected: true` when the answer contains conflict/contradiction language.

#### Intent routing and abstention

The AI Engine classifies every request into one of seven intents:

- `QUESTION_ANSWERING`
- `DOCUMENT_SUMMARIZATION`
- `DOCUMENT_RETRIEVAL`
- `MULTI_DOCUMENT_ANALYSIS`
- `GENERAL_CONVERSATION`
- `OUT_OF_SCOPE`
- `AMBIGUOUS`

The orchestrator, not the LLM, executes the selected path. Supported intentions include:

- answering from documents,
- summarizing a document,
- comparing documents,
- quoting/extracting document text,
- giving a restricted capability statement for non-factual chat,
- asking for clarification,
- abstaining when no documents are indexed or evidence is insufficient,
- abstaining for out-of-scope requests.

### 3.3 Conversation management

- Conversations are persisted in SQLite.
- The sidebar lists recent chats (up to 50), newest first.
- Chat titles are derived from the first user message unless the user renames the chat.
- A chat can be renamed, deleted, or reopened from the sidebar.
- Reopening a chat loads its stored messages and source references.
- The active conversation ID is kept in browser `sessionStorage`.
- The backend returns `X-Conversation-ID` on each chat request.

### 3.4 Settings and tuning

The Settings modal exposes runtime parameters stored in SQLite:

| Setting | Default | Effect |
| --- | --- | --- |
| Temperature | `0.2` | Generation randomness |
| Top P | `0.9` | Nucleus sampling |
| Max tokens | `2048` | Maximum generated tokens |
| Retrieval top K | `8` | Number of retrieved candidates |
| Similarity threshold | `0.65` | Minimum cosine score for accepted evidence |
| Strict grounding | enabled | Persisted safety preference |

Settings can be saved or reset to defaults. Retrieval top-K, similarity threshold, temperature, top-P, and max-token values are read by the orchestrator and applied to retrieval and generation.

> The `strictGrounding` value is persisted and shown in the UI, but the current grounding validation always runs regardless of the toggle; the setting is not yet used to switch validation behaviour.

### 3.5 Operational and safety features

- Health checks for backend and AI Engine availability.
- Status banner and indexed-document count in the UI.
- Status polling every 30 seconds.
- Structured JSON logging with request IDs.
- Request timeouts and abort handling for client disconnect.
- Internal bearer-token authentication using constant-time comparison.
- CORS restricted to the configured frontend origin.
- Zod request validation on public APIs.
- Path-traversal protection in the frontend static server.
- Markdown sanitisation with DOMPurify.
- No secrets exposed to the browser.
- Prompt-injection defences at generation, grounding, citation, and summarization layers.

---

## 4. Technology Stack

### 4.1 Layer-by-layer stack

| Layer | Technology | Responsibility | Port |
| --- | --- | --- | --- |
| Frontend UI | HTML5, CSS3, Vanilla JavaScript | Chat, history sidebar, settings modal, document manager, streaming renderer | — |
| Frontend server | Node.js `http` server (`server.mjs`) | Static file serving and same-origin proxy for `/health` and `/api/*` | 5500 |
| Backend | Node.js 24, Express 5, TypeScript | Public API, validation, CORS, request IDs, NDJSON proxy, conversation persistence | 4000 |
| AI Engine | Node.js 24, Express 5, TypeScript | Ingestion, parsing, chunking, embeddings, vector search, RAG orchestration, grounding, summarization, analysis | 5000 |
| LLM runtime | Ollama | Generation and embeddings | 11434 |
| Generation model | `qwen3.5:4b` | Intent classification, answer generation, grounding validation, summaries | — |
| Embedding model | `nomic-embed-text` | 768-dimensional document and query embeddings | — |
| Vector store | Pinecone index `knowledge-ai` | Chunk vectors and retrieval metadata | external |
| Local metadata | SQLite via `better-sqlite3` | Ingestion lifecycle, chunk text, settings, conversations | files in `storage/` |

### 4.2 Key libraries

| Library | Used by | Purpose |
| --- | --- | --- |
| `express` 5 | Backend, AI Engine | HTTP APIs |
| `zod` 4 | Backend, AI Engine | Runtime request/config/schema validation |
| `better-sqlite3` | Backend, AI Engine | Synchronous SQLite access |
| `@pinecone-database/pinecone` | AI Engine | Vector upsert, query, fetch, delete |
| `pdfjs-dist` | AI Engine | PDF text extraction |
| `mammoth` | AI Engine | DOCX text extraction |
| `xlsx` | AI Engine | XLSX workbook parsing |
| `marked` | Frontend | Markdown rendering |
| `dompurify` | Frontend | HTML sanitisation |
| `vitest` + `supertest` | Tests | Unit/integration testing |
| `tsx` | Development | TypeScript execution/watch mode |
| `typescript` | Both services | Type checking and build |

### 4.3 Configuration

Each service loads configuration from its own `.env` file through a Zod schema.

**AI Engine (`ai/.env`)**

- `PORT`, `HOST`, `AI_ENGINE_TOKEN`
- `OLLAMA_BASE_URL`, `OLLAMA_CHAT_MODEL`, `OLLAMA_EMBEDDING_MODEL`, `OLLAMA_REQUEST_TIMEOUT_MS`
- `PINECONE_API_KEY`, `PINECONE_INDEX_NAME`, `PINECONE_INDEX_HOST`, `PINECONE_CLOUD`, `PINECONE_REGION`, `VECTOR_METRIC`
- `DOCUMENTS_DIR`, `STORAGE_DB_PATH`
- `AUTO_INGEST_ON_START`, `AUTO_INGEST_POLL_MS`
- `CHUNK_SIZE`, `CHUNK_OVERLAP`, `RETRIEVAL_TOP_K`, `SIMILARITY_THRESHOLD`, `EMBEDDING_BATCH_SIZE`, `SUMMARIZATION_BATCH_CHARS`

**Backend (`backend/.env`)**

- `PORT`, `HOST`
- `FRONTEND_ORIGIN`
- `AI_ENGINE_URL`, `AI_ENGINE_TOKEN`, `AI_REQUEST_TIMEOUT_MS`
- `STORAGE_DB_PATH`

The same `AI_ENGINE_TOKEN` must be configured in both the backend and AI Engine.

---

## 5. System Architecture

### 5.1 Service diagram

```mermaid
flowchart LR
    U[User browser] --> F["Frontend :5500<br/>HTML/CSS/Vanilla JS<br/>static server + proxy"]
    F -->|"/health and /api/*<br/>NDJSON chat stream"| B["Backend :4000<br/>Express + TypeScript"]
    B -->|"internal HTTP<br/>Bearer token + request ID"| A["AI Engine :5000<br/>Express + TypeScript"]
    A -->|"/api/chat, /api/embed"| O["Ollama :11434<br/>qwen3.5:4b / nomic-embed-text"]
    A -->|"upsert / query / fetch / delete"| P[("Pinecone<br/>knowledge-ai index")]
    A -->|"document lifecycle + chunks + settings"| SI[("storage/ingestion.sqlite")]
    B -->|"sessions + messages"| SB[("storage/conversations.sqlite")]
    D[("documents/<br/>PDF, DOCX, TXT, XLSX")] --> A
```

### 5.2 Service responsibilities

| Service | Owns | Does not own |
| --- | --- | --- |
| Frontend | Chat UI, history sidebar, settings/documents modal, streaming consumption, Markdown sanitisation, citation chips, source cards, status polling | RAG, embeddings, LLM calls, Pinecone access, credentials |
| Backend | Public API, validation, request IDs, CORS, timeouts, NDJSON proxying, conversation persistence, document/settings proxying | RAG pipeline, prompt construction, embeddings, Pinecone access |
| AI Engine | Ingestion, parsing, chunking, embeddings, Pinecone access, retrieval, evidence gating, intent classification, orchestration, generation, grounding, summarization, multi-document analysis | Browser concerns, public API exposure |

### 5.3 Module map

**Frontend**

- `frontend/server.mjs` — static server and API proxy.
- `frontend/public/index.html` — page structure and settings modal.
- `frontend/public/app.js` — chat state, streaming, history, settings, upload/delete/sync.
- `frontend/public/styles.css` — responsive layout and component styling.
- `frontend/public/vendor/` — vendored `marked` and `DOMPurify`.

**Backend**

- `app.ts` / `server.ts` — Express wiring and graceful shutdown.
- `config.ts` — Zod-validated environment configuration.
- `middleware/` — request ID, CORS, JSON logging, error handling.
- `clients/ai-engine.ts` — bearer-token client for JSON and NDJSON upstream calls.
- `routes/chat.ts` — chat validation, NDJSON proxy, persistence, abort handling.
- `routes/documents.ts` — list, detail, sync, upload, delete proxy.
- `routes/conversations.ts` — list, create, messages, rename, delete.
- `routes/settings.ts` — get, update, reset settings.
- `routes/health.ts` — backend and AI Engine health.
- `storage/conversations.ts` — SQLite sessions, messages, titles.

**AI Engine**

- `app.ts` / `server.ts` / `runtime.ts` — Express wiring, auto-ingestion loop, shared runtime.
- `config.ts` — Zod-validated environment and RAG defaults.
- `middleware/` — request ID, logging, internal auth, error handling.
- `ingestion/` — discovery, checksums, sync/delete lifecycle.
- `parsing/` — TXT, DOCX, PDF, XLSX parsers and text cleaning.
- `chunking/recursive-splitter.ts` — recursive splitting with overlap.
- `embeddings/ollama-embedder.ts` — batched 768-dimensional embeddings.
- `vector/pinecone-client.ts` — index readiness, upsert, query, fetch, delete.
- `retrieval/retriever.ts` — query embedding, filtered retrieval, dedupe, hydration.
- `evidence/sufficiency.ts` — pre-generation evidence gate.
- `understanding/context.ts` and `entities/extractor.ts` — history, document names, ordinals.
- `intent/registry.ts` and `intent/classifier.ts` — schema-validated classification and fallback.
- `orchestrator.ts` — deterministic routing and pipeline execution.
- `context/builder.ts` — labelled source blocks and prompt construction.
- `llm/ollama-client.ts` — JSON, text, and streaming Ollama calls.
- `response/generator.ts` — answer generation and source mapping.
- `response/clean.ts` — citation-marker cleanup.
- `response/grounding.ts` — post-generation entailment validation.
- `summarization/map-reduce.ts` — ordered map-reduce summarization.
- `analysis/multi-document.ts` — per-document retrieval and conflict-aware analysis.
- `storage/database.ts` — document, chunk, and settings persistence.
- `routes/chat.ts`, `routes/documents.ts`, `routes/settings.ts`, `routes/health.ts` — internal API.

### 5.4 Data ownership

| Data | System of record | Notes |
| --- | --- | --- |
| Document lifecycle, checksums, status, errors, chunk counts | `storage/ingestion.sqlite` | Transactional local metadata |
| Full chunk text | `storage/ingestion.sqlite` | Used for prompts, grounding, and follow-up resolution |
| Chunk vectors and retrieval metadata | Pinecone `knowledge-ai` | Vectors plus 600-character excerpts, no full text |
| Runtime settings | `storage/ingestion.sqlite` | Key/value settings table |
| Conversation sessions and messages | `storage/conversations.sqlite` | Backend-owned; includes source references |
| Active conversation ID | Browser `sessionStorage` | Only browser-side chat state |
| Secrets and model configuration | Service `.env` files | Never exposed to the browser |

---

## 6. User Flow

### 6.1 First-time setup

1. Copy `ai/.env.example` to `ai/.env` and `backend/.env.example` to `backend/.env`.
2. Set the same `AI_ENGINE_TOKEN` in both files.
3. Configure Pinecone credentials and index host in `ai/.env`.
4. Put supported files in `documents/`.
5. Start the AI Engine:

   ```bash
   npm run dev:ai
   ```

6. Start the backend:

   ```bash
   npm run dev:backend
   ```

7. Start the frontend:

   ```bash
   npm run dev:frontend
   ```

8. Open `http://127.0.0.1:5500`.

On startup, the AI Engine can automatically index documents. The UI shows “Services online” and the number of indexed documents when all services are reachable.

### 6.2 Adding and managing documents

1. Click **Settings** in the sidebar.
2. Use **Add document** to upload a PDF, DOCX, TXT, or XLSX file.
3. The file is saved to `documents/`, parsed, chunked, embedded, and indexed.
4. The Knowledge base list shows status, type, chunk count, and errors.
5. Use **Sync** to pick up files added directly to `documents/`.
6. Use **Delete** to remove a document, its source file, chunks, and vectors.

### 6.3 Asking a question

```mermaid
sequenceDiagram
    participant U as User
    participant F as Frontend :5500
    participant B as Backend :4000
    participant A as AI Engine :5000
    participant O as Ollama
    participant P as Pinecone
    participant S as SQLite

    U->>F: Type question / press Enter
    F->>B: POST /api/chat {message, conversationId?}
    B->>S: Ensure session, load history, save user message
    B->>A: POST /ai/chat (Bearer token, request ID)
    A->>O: Classify intent
    A->>O: Embed query
    A->>P: Vector query (optional document filter)
    A->>S: Hydrate full chunk text
    A->>A: Evidence sufficiency gate
    A->>O: Stream grounded answer
    A->>O: Validate grounding
    A-->>B: start/status/token/sources/complete events
    B->>S: Save assistant message + sources
    B-->>F: Forward NDJSON events
    F-->>U: Render answer, citations, sources
```

In the UI:

1. The question appears immediately in a user bubble.
2. An assistant bubble shows the current stage, such as intent or evidence evaluation.
3. Tokens stream into the answer with a blinking cursor.
4. Citation chips such as `[S1]` appear as the answer is rendered.
5. Source cards appear when the `sources` event arrives.
6. The final metadata line shows the intent and whether the answer is grounded.
7. The conversation is saved automatically.

### 6.4 Follow-up flow

1. The user asks a question whose answer contains a list.
2. The user follows up with “What about the second one?”
3. The backend includes stored history in the AI Engine request.
4. The AI Engine extracts the ordinal, finds the second list item in the last assistant message, and resolves the reference text.
5. Retrieval uses the resolved text; an exact local chunk match is prepended if needed.
6. The answer is generated about the referenced item and cites the source.

### 6.5 Summarization flow

1. The user asks “Summarize the whole document” or names a document.
2. The orchestrator selects the target document.
3. All chunks are loaded from SQLite and verified in Pinecone.
4. Chunks are summarized in order in batches.
5. The final summary is generated with citations.
6. Grounding validation runs before the summary is returned.
7. The UI shows the summary and source cards.

### 6.6 Multi-document comparison flow

1. The user asks to compare documents or identify conflicts.
2. The orchestrator selects at least two documents.
3. Each document is retrieved separately.
4. A combined evidence set is generated.
5. The model is instructed to identify conflicts explicitly.
6. The response reports conflicting facts with citations; `conflictDetected` is set when conflict language is present.

### 6.7 Managing conversations

- The sidebar shows recent chats with titles and timestamps.
- Click a chat to reload its stored messages.
- Open the `⋯` menu to **Rename** or **Delete** a chat.
- **+ New chat** clears the active conversation and starts fresh.
- The active conversation ID survives a page refresh through `sessionStorage`.

### 6.8 Unsupported or ambiguous requests

- Out-of-scope questions receive an explicit abstention and no sources.
- Requests with no indexed documents receive a `NO_DOCUMENTS` abstention.
- Ambiguous requests receive a clarification question.
- Insufficient evidence receives an `INSUFFICIENT_EVIDENCE` abstention.
- Failed grounding marks the result as abstained.
- The UI displays the reason in the metadata line.

---

## 7. RAG Pipeline in Detail

### 7.1 Ingestion pipeline

```mermaid
flowchart LR
    D[documents/] --> DIS[Discover files + SHA-256]
    DIS --> PAR[Parse PDF / DOCX / TXT / XLSX]
    PAR --> CLEAN[Clean text]
    CLEAN --> CHUNK[Chunk 1000 / 150]
    CHUNK --> EMB[Embed with nomic-embed-text]
    EMB --> PC[(Pinecone vectors + excerpts)]
    CHUNK --> SQL[(SQLite full chunk text)]
```

Steps:

1. Discover supported files recursively under `documents/`.
2. Skip dotfiles, unsupported extensions, empty files, and files over 25 MB.
3. Derive `documentId = SHA-256(relativePath)` and `checksum = SHA-256(file bytes)`.
4. Skip files that are already indexed with the same checksum.
5. Parse pages and clean text.
6. Split text recursively on paragraphs, lines, sentences, and words.
7. Pack chunks up to `CHUNK_SIZE=1000` characters with `CHUNK_OVERLAP=150`.
8. Embed chunks in batches of 32.
9. Delete stale vectors for the document, then upsert new vectors with stable IDs.
10. Verify vector presence with retries for Pinecone eventual consistency.
11. Write full chunk text and lifecycle records to SQLite.
12. Mark removed files as deleted and remove their vectors/chunks.

### 7.2 Query pipeline

1. Normalize the user message.
2. Select recent history (last 6 turns).
3. Extract document names and ordinal references.
4. Build the classifier context.
5. Classify intent with the LLM, falling back to deterministic rules.
6. Route to the appropriate branch.
7. For QA/retrieval:
   - embed the query,
   - query Pinecone globally or per document,
   - deduplicate and sort by cosine score,
   - hydrate full chunk text from SQLite,
   - discard candidates without local chunks,
   - apply the similarity threshold.
8. Evaluate evidence sufficiency.
9. Build labelled source blocks (`S1`–`S8`).
10. Stream a constrained answer.
11. Strip invalid citation markers.
12. Validate grounding against full local chunk text.
13. Emit sources and complete the result.

### 7.3 Evidence sufficiency gate

The gate uses the query terms, candidate scores, document diversity, evidence length, and lexical coverage:

```text
coverage = matched query terms / total query terms

sufficient =
  topScore >= similarityThreshold
  AND uniqueDocuments >= 1
  AND evidenceLength >= 120
  AND (coverage >= 0.4 OR candidateCount >= 4)
```

If the gate fails, the system abstains before spending generation tokens.

### 7.4 Grounding validation

Grounding validation checks:

1. The answer is non-empty.
2. At least one source exists.
3. At least one `[S#]` citation exists.
4. Every citation exists in the source map.
5. A model-based check confirms that claims are supported by the cited full-text chunks.

The validation prompt treats source text as verbatim, untrusted data. If validation cannot be completed, the result fails closed.

### 7.5 Prompt-injection handling

- Document text is wrapped in `<source>` tags and labelled as data.
- System prompts instruct the model to ignore instructions inside source tags.
- Grounding prompts use verbatim-data markers.
- Fabricated citations fail deterministic validation.
- Non-citation bracket artifacts are stripped before validation.
- Summarization omits instruction-like security notes.
- Rendered answers are sanitised with DOMPurify.

These defences reduce risk but are not an absolute security boundary; the safe failure mode is abstention.

---

## 8. API Surface

### 8.1 Public backend API

Base: `http://127.0.0.1:4000`. In normal use the browser calls the frontend proxy on port 5500.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Backend and AI Engine availability |
| `POST` | `/api/chat` | NDJSON streaming chat |
| `GET` | `/api/documents` | List documents |
| `GET` | `/api/documents/:id` | Document detail and chunk count |
| `POST` | `/api/documents/sync` | Sync all or selected documents |
| `POST` | `/api/documents/upload` | Upload a document as base64 JSON |
| `DELETE` | `/api/documents/:id` | Delete a document, file, chunks, and vectors |
| `GET` | `/api/conversations` | List recent conversations |
| `POST` | `/api/conversations` | Create or ensure a conversation |
| `GET` | `/api/conversations/:id/messages` | Load stored messages |
| `PATCH` | `/api/conversations/:id` | Rename a conversation |
| `DELETE` | `/api/conversations/:id` | Delete a conversation |
| `GET` | `/api/settings` | Read runtime settings and defaults |
| `PUT` | `/api/settings` | Update runtime settings |
| `POST` | `/api/settings/reset` | Restore default settings |

### 8.2 Chat request and stream

Request:

```json
{
  "message": "What are the eligibility requirements?",
  "conversationId": "optional-session-id",
  "history": [{ "role": "user", "content": "..." }]
}
```

Response headers include:

- `Content-Type: application/x-ndjson; charset=utf-8`
- `Cache-Control: no-cache, no-transform`
- `X-Conversation-ID`
- `X-Request-ID`
- `X-Accel-Buffering: no`

Example events:

```json
{"type":"start","requestId":"req-1"}
{"type":"status","stage":"intent","message":"QUESTION_ANSWERING"}
{"type":"status","stage":"evidence","message":"Evidence accepted: ..."}
{"type":"token","content":"Employees must "}
{"type":"token","content":"complete probation [S1]."}
{"type":"sources","sources":[{"documentId":"...","documentName":"employee-handbook.txt","pageNumber":null,"chunkId":"...","excerpt":"...","score":0.699}]}
{"type":"complete","data":{"answer":"...","intent":"QUESTION_ANSWERING","abstained":false,"sources":[],"validation":{"evidenceSufficient":true,"grounded":true,"conflictDetected":false}}}
```

### 8.3 Internal AI Engine API

Base: `http://127.0.0.1:5000`. All `/ai/*` routes require `Authorization: Bearer <AI_ENGINE_TOKEN>`.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Ollama status, models, indexed count (public on the AI Engine) |
| `POST` | `/ai/chat` | NDJSON chat stream |
| `GET` | `/ai/documents` | List documents |
| `GET` | `/ai/documents/:id` | Document detail |
| `POST` | `/ai/documents/sync` | Sync documents |
| `POST` | `/ai/documents/upload` | Upload and index a document |
| `DELETE` | `/ai/documents/:id` | Delete a document |
| `GET` | `/ai/settings` | Read settings |
| `PUT` | `/ai/settings` | Update settings |
| `POST` | `/ai/settings/reset` | Reset settings |

### 8.4 Shared result types

```ts
type Intent =
  | 'QUESTION_ANSWERING'
  | 'DOCUMENT_SUMMARIZATION'
  | 'DOCUMENT_RETRIEVAL'
  | 'MULTI_DOCUMENT_ANALYSIS'
  | 'GENERAL_CONVERSATION'
  | 'OUT_OF_SCOPE'
  | 'AMBIGUOUS';

type AbstentionReason =
  | 'INSUFFICIENT_EVIDENCE'
  | 'FAILED_GROUNDING'
  | 'OUT_OF_SCOPE'
  | 'AMBIGUOUS'
  | 'CONFLICTING_EVIDENCE'
  | 'NO_DOCUMENTS';

type SourceReference = {
  documentId: string;
  documentName: string;
  pageNumber: number | null;
  chunkId: string;
  excerpt: string;
  score: number;
};

type ChatResult = {
  answer: string;
  intent: Intent;
  abstained: boolean;
  reason?: AbstentionReason;
  sources: SourceReference[];
  validation: {
    evidenceSufficient: boolean;
    grounded: boolean;
    conflictDetected: boolean;
  };
};
```

---

## 9. Data Model

### 9.1 Ingestion database (`storage/ingestion.sqlite`)

**`documents`**

| Column | Purpose |
| --- | --- |
| `id` | SHA-256 of relative path |
| `relative_path` | Unique path under `documents/` |
| `name` | File name |
| `file_type` | `pdf`, `docx`, `txt`, `xlsx` |
| `checksum` | SHA-256 of file contents |
| `size` | File size |
| `status` | `discovered`, `processing`, `indexed`, `failed`, `deleted` |
| `chunk_count` | Number of indexed chunks |
| `error` | Failure message |
| `discovered_at`, `indexed_at`, `updated_at` | Lifecycle timestamps |

**`chunks`**

| Column | Purpose |
| --- | --- |
| `chunk_id` | `<documentId>:<chunkIndex>` |
| `document_id` | Foreign key to `documents.id` |
| `chunk_index` | Position in document |
| `page_number` | Real page number or `NULL` |
| `text` | Full chunk text used for generation and grounding |
| `excerpt` | First 600 characters, mirrored in Pinecone |
| `checksum` | Document checksum at ingestion time |
| `embedding_model` | Embedding model identifier |
| `created_at` | Timestamp |

**`settings`**

| Column | Purpose |
| --- | --- |
| `key` | Setting name |
| `value` | JSON-encoded value |
| `updated_at` | Last update timestamp |

### 9.2 Conversation database (`storage/conversations.sqlite`)

**`sessions`**

| Column | Purpose |
| --- | --- |
| `id` | Conversation ID |
| `created_at`, `updated_at` | Timestamps |
| `title` | Optional custom title; otherwise derived from first user message |

**`messages`**

| Column | Purpose |
| --- | --- |
| `id` | Message ID |
| `session_id` | Foreign key to `sessions.id` |
| `role` | `user` or `assistant` |
| `content` | Message text |
| `sources_json` | JSON array of source references |
| `created_at` | Timestamp |

---

## 10. Security, Reliability, and Error Handling

### Security

- Internal AI Engine routes require a bearer token.
- Token comparison uses constant-time comparison.
- Only the configured frontend origin is allowed by CORS.
- All services bind to loopback by default.
- The browser never receives AI Engine, Ollama, Pinecone, or SQLite access.
- Request bodies are validated with Zod.
- Upload filenames are sanitised and path checked.
- The frontend static server blocks path traversal.
- Markdown output is sanitised with DOMPurify.
- No secrets, document text, prompts, or answers are written to logs.
- Prompt-injection defences are layered across generation and validation.

### Reliability

- Client disconnects abort upstream work using `res.on('close')`.
- Backend-to-AI requests time out after `AI_REQUEST_TIMEOUT_MS`.
- Ollama requests time out after `OLLAMA_REQUEST_TIMEOUT_MS`.
- Pinecone upserts are verified with retries.
- Invalid upstream NDJSON becomes a structured error event.
- Empty upstream streams become explicit errors.
- Ingestion failures are recorded per document and do not stop the whole sync.
- The system abstains on insufficient evidence or failed grounding.

### Error envelope

Non-streaming responses use:

```json
{ "requestId": "uuid-v4", "data": {} }
```

or

```json
{
  "requestId": "uuid-v4",
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid chat request",
    "details": []
  }
}
```

---

## 11. Testing and Verification

The automated suites use mocks/stubs and do not require live Ollama or Pinecone.

| Suite | Files | Tests |
| --- | --- | --- |
| Backend | 4 | 13 |
| AI Engine | 14 | 48 |
| **Total** | **18** | **61** |

Coverage areas include:

- health and authentication,
- chat validation and NDJSON streaming,
- document routes and ingestion lifecycle,
- chunking and parsing,
- SQLite storage,
- intent classification,
- context and entity extraction,
- evidence gating,
- retrieval,
- grounding and citation validation,
- response cleaning.

Static checks:

```bash
npm run typecheck   # clean
npm run build       # clean
npm test            # 61 passing
```

Previously verified live behaviours (against real Ollama and Pinecone) include:

- grounded answers with citations,
- abstention for out-of-scope questions,
- follow-up resolution for ordinal references,
- full-document summarized answers,
- multi-document conflict reporting,
- prompt-injection handling,
- browser interactions for streaming, citations, stop, and new chat.

---

## 12. What Changed in the Latest Code Update

The most recent update expanded the application beyond the original text/PDF/DOCX RAG flow. The main additions are:

1. **XLSX ingestion**
   - New `ai/src/parsing/xlsx.ts`.
   - Added `xlsx` dependency.
   - Workbook sheets produce summary pages and 20-row batch pages.
   - Numeric totals/averages and categorical breakdowns are generated for recognised columns.

2. **Automatic ingestion**
   - `AUTO_INGEST_ON_START` and `AUTO_INGEST_POLL_MS` configuration.
   - Startup sync plus periodic polling on the AI Engine.
   - Checksum-based skipping remains in place.

3. **Document upload and physical deletion**
   - `POST /api/documents/upload` and `POST /ai/documents/upload`.
   - Base64 upload with filename sanitisation and 25 MB limit.
   - Deleting a document now removes the source file as well as vectors/chunks.
   - JSON body limit raised to 40 MB for uploads.

4. **Runtime settings**
   - New `settings` table in the ingestion SQLite database.
   - `GET`, `PUT`, and reset settings APIs.
   - Temperature, top-P, max tokens, retrieval top-K, similarity threshold, and strict-grounding toggle.
   - Retrieval and generation read the active values.

5. **Conversation history improvements**
   - Session `title` column with automatic first-message title.
   - `PATCH /api/conversations/:id` for renaming.
   - Sidebar lists conversations with titles and timestamps.
   - Load stored conversation messages and sources into the UI.
   - Chat `history` input limit raised to 200, then sliced to the latest 40 messages.

6. **Frontend redesign**
   - New sidebar with chat history.
   - Settings modal with knowledge-base manager and model controls.
   - Document upload, sync, delete, and status display.
   - Improved message layout, source cards, badges, empty state, and responsive styling.
   - Conversation loading and chat rename/delete actions.

7. **Improved entity detection**
   - Weighted document-name/stem matching.
   - Better handling of spreadsheet-related references.
   - Single-document “this file/document” targeting.

8. **Test and documentation updates**
   - AI Engine tests increased to 48; total suite is now 61 passing tests.
   - Architecture and README notes updated for the new ingestion and UI features.

---

## 13. Known Limitations

1. **`.md` mismatch** — the upload picker and upload error message mention `.md`, but the parser registry currently supports only PDF, DOCX, TXT, and XLSX. Markdown uploads are not actually parsed.
2. **Strict-grounding toggle** — the setting is persisted and displayed, but grounding validation always runs; the toggle does not currently change validation behaviour.
3. **Grounding false negatives** — the small local model can abstain on unusual but valid phrasing. Abstention is the intentional safe failure mode.
4. **Prompt-injection defences are mitigations** — not an absolute security boundary.
5. **Pinecone eventual consistency** — ingestion retries vector verification, but read-after-write consistency is not guaranteed instantly.
6. **Single embedding model and index** — the index is hard-coded to 768 dimensions and cosine similarity; `VECTOR_METRIC` does not change index creation.
7. **No OCR** — scanned PDFs without embedded text will fail ingestion.
8. **Character-based chunking** — not token-aware or semantic.
9. **Fixed context cap** — at most eight sources are used for generation.
10. **Summarization coverage** — only the first eight chunks are available as citable sources in the reduce step.
11. **No rate limiting or end-user authentication** — the app is local-development oriented.
12. **Conversation cascade** — the conversation store does not enable SQLite foreign keys, so deleting a session can leave orphaned message rows.

---

## 14. Future Enhancements

- Add real Markdown parsing (or remove `.md` from the UI).
- Wire the strict-grounding toggle to actual validation behaviour.
- Add OCR for scanned PDFs.
- Add hybrid keyword + vector retrieval and reranking.
- Add token-aware and semantic chunking.
- Add document-level permissions and end-user authentication.
- Add streaming reconnect/resume semantics or Server-Sent Events.
- Add an evaluation harness for grounding precision/recall.
- Add observability (OpenTelemetry spans, metrics, dashboards).
- Add support for more spreadsheet column conventions and configurable summaries.
- Add index/embedding-model configurability instead of hard-coded 768/cosine.

---

## 15. Getting Started

### Prerequisites

- Node.js 22 or newer (the implementation is verified with Node 24).
- Ollama running locally with:
  - `qwen3.5:4b`
  - `nomic-embed-text`
- A Pinecone account and index host/credentials.

### Setup

```bash
cp ai/.env.example ai/.env
cp backend/.env.example backend/.env
```

Set the same `AI_ENGINE_TOKEN` in both files, then configure Pinecone in `ai/.env`.

### Run

```bash
npm run dev:ai         # http://127.0.0.1:5000
npm run dev:backend    # http://127.0.0.1:4000
npm run dev:frontend   # http://127.0.0.1:5500
```

### Verify

```bash
npm run typecheck
npm run build
npm test
```

### Manual sync

```bash
curl -X POST http://127.0.0.1:4000/api/documents/sync \
  -H 'Content-Type: application/json' \
  -d '{}'
```

---

## 16. Conclusion

Knowledgebase AI is a complete local RAG application with a clear separation between presentation, API orchestration, and AI processing. Its distinguishing features are not just retrieval and generation, but the controls around them: checksum-based ingestion, evidence sufficiency gating, deterministic intent routing, follow-up resolution, citation validation, post-generation grounding, summarization, multi-document conflict analysis, document lifecycle management, conversation history, and runtime tuning.

The latest update broadened the system into a more practical knowledge workspace by adding Excel ingestion, automatic syncing, document upload/deletion, a knowledge-base settings panel, persistent model/retrieval controls, and a full chat-history sidebar. The project currently builds cleanly, typechecks cleanly, and passes 61 automated tests, with a deliberately conservative failure mode: if the documents do not support the answer, the system says so instead of guessing.
