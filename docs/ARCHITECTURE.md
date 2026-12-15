# Architecture (implemented)

This describes the running implementation, not a proposal. Every component listed below exists in `knowledge-ai/`.

## 1. Hard constraints

- The browser talks only to the backend; it never contacts Ollama, Pinecone, or internal AI Engine endpoints.
- The backend is an API/orchestration layer: validation, request IDs, CORS, timeouts, conversation persistence, and NDJSON proxying. It contains no RAG, embedding, LLM, or chunking logic.
- The AI Engine owns the complete AI lifecycle and is the only service that calls Ollama and Pinecone.
- Every factual answer must be backed by retrieved document evidence; otherwise the system abstains.
- Document text is untrusted data, never instructions.
- Configuration comes from per-service environment files. No secrets appear in source, logs, docs, or frontend responses.

## 2. Service communication

```mermaid
flowchart LR
    U[User browser] --> F["Frontend :5500<br/>HTML/CSS/Vanilla JS"]
    F -->|"dev-server proxy: /health, /api/*<br/>POST /api/chat (NDJSON)"| B["Backend :4000<br/>Express + TypeScript"]
    B -->|"internal HTTP + bearer token"| A["AI Engine :5000<br/>Express + TypeScript"]
    A -->|"HTTP /api/chat, /api/embed"| O["Ollama :11434<br/>qwen3.5:4b / nomic-embed-text"]
    A -->|"Pinecone SDK<br/>upsert / query / fetch / delete"| P[("Pinecone index knowledge-ai")]
    A -->|"lifecycle records"| SL[("storage/ingestion.sqlite")]
    B -->|"conversation records"| SB[("storage/conversations.sqlite")]
    D[("documents/<br/>PDF, DOCX, TXT")] --> A
```

All three services bind to `127.0.0.1`. Internal `/ai/*` routes require `Authorization: Bearer <AI_ENGINE_TOKEN>`; the token is never sent to the browser.

## 3. Responsibilities

| Service | Owns | Does not own |
| --- | --- | --- |
| Frontend (`frontend/public/`, `frontend/server.mjs`) | Chat UI, in-session conversation ID, streaming consumption, sanitized markdown rendering, citation chips/source panels, loading/empty/error states, status polling, same-origin `/health` and `/api/*` proxy | LLM calls, vector search, document parsing, credentials |
| Backend (`backend/src/`) | Request validation, request IDs, CORS for `127.0.0.1:5500`, timeouts, structured errors, NDJSON proxy, document management proxy, conversation persistence | RAG pipeline, embeddings, LLM prompts, Pinecone access, ingestion logic |
| AI Engine (`ai/src/`) | Ingestion, parsing, cleaning, chunking, embeddings, Pinecone access, retrieval, evidence gates, context building, intent classification, routing, generation, grounding validation, summarization, multi-document analysis | Browser concerns, public API exposure |

## 4. Implemented module map

### Backend

- `app.ts` / `server.ts` — Express wiring, graceful shutdown, conversation store creation.
- `config.ts` — Zod-validated environment configuration.
- `middleware/` — request IDs, JSON logging, CORS, error handling.
- `clients/ai-engine.ts` — bearer-token client for JSON and NDJSON upstream calls.
- `routes/chat.ts` — chat validation, NDJSON proxy, conversation persistence, stop/abort handling, asynchronous memory trigger after a completed answer.
- `clients/memory.ts` — fire-and-forget memory analysis guarded by `MEMORY_EXTRACTION_ENABLED`.
- `routes/documents.ts` — document list/detail/upload/sync/delete proxy.
- `routes/business.ts` — business profile proxy.
- `routes/memory.ts` — memory list/get/patch/delete/analyze proxy.
- `routes/strategies.ts` — strategy list/generate/get/delete proxy.
- `routes/dashboard.ts` — AI knowledge summary merged with conversation counts.
- `routes/analytics.ts` — categorised analytics proxy (Pinecone stats + indexed records).
- `routes/insights.ts` — deterministic business analytics proxy (`GET /api/insights`, `POST /api/insights/query`); the AI Engine validates every column, aggregation and row limit.
- `routes/conversations.ts` — conversation CRUD and message history.
- `storage/conversations.ts` — SQLite conversation sessions and messages (including source references), plus aggregate stats.

### AI Engine

- `app.ts` / `server.ts` / `runtime.ts` — Express wiring and shared runtime (store, embedder, vector store, orchestrator).
- `config.ts` — Zod-validated environment configuration and retrieval/summarization defaults.
- `types.ts` — intent registry, `ChatResult`, and the NDJSON event union.
- `middleware/` — request IDs, JSON logging, constant-time internal bearer-token check, error handling.
- `ingestion/` — discovery, SHA-256 checksums, upload/virtual-document ingestion, and the sync/delete lifecycle. Full file sync never deletes business profile or memory documents.
- `parsing/` — TXT, DOCX (`mammoth`), PDF (`pdfjs-dist`), spreadsheet (XLSX/CSV), and text cleaning.
- `chunking/recursive-splitter.ts` — recursive paragraph/sentence/word splitting with overlap.
- `business/profile.ts` — profile merge/completeness and virtual-document indexing under `business-profile`.
- `memory/extractor.ts` + `memory/service.ts` — evidence-constrained extraction, dedupe/contradiction handling, lifecycle statuses, active-only indexing.
- `strategy/generator.ts` — five-category evidence retrieval, sufficiency, structured validation, numeric-claim validation.
- `analytics/folders.ts` — groups uploaded files into stable file-type folders and computes per-file chunk/size/share analytics for the dashboard.
- `analytics/engine.ts` — deterministic KPI summary, validated aggregate execution, monthly trends, verified insights and suggested focus over persisted dataset rows.
- `analytics/planner.ts` — analytics-question detection, heuristic multi-part planning, monthly trend plans, and a validated LLM query fallback.
- `analytics/response.ts` + `analytics/digest.ts` — computed-results evidence for cited chat answers and a verified digest for strategy evidence.
- `routes/business.ts`, `routes/memory.ts`, `routes/strategies.ts`, `routes/dashboard.ts`, `routes/analytics.ts`, `routes/insights.ts` — internal APIs for the new features.
- `embeddings/ollama-embedder.ts` — `POST /api/embed`, 768-dimensional vectors.
- `vector/pinecone-client.ts` — index readiness, upsert, query with metadata filters, `fetch`, and delete-by-filter.
- `retrieval/retriever.ts` — query embedding, filtered query, deduplication, stale-ID filtering, full-text hydration, business-aware file/virtual knowledge ranking.
- `evidence/sufficiency.ts` — pre-generation gate (score, count, term coverage).
- `understanding/context.ts` + `entities/extractor.ts` — message normalization, recent-history selection, document-name and ordinal-reference resolution.
- `intent/registry.ts` + `intent/classifier.ts` — strict schema-validated classification with deterministic fallback.
- `orchestrator.ts` — owns all routing and pipeline execution.
- `context/builder.ts` — labelled source blocks and anti-injection framing for generation and validation.
- `llm/ollama-client.ts` — `completeJson`, `completeText`, and `streamText`; `think: false` everywhere.
- `response/generator.ts` — constrained answer generation and source-reference mapping.
- `response/clean.ts` — removes non-citation bracket artifacts before validation.
- `response/grounding.ts` — post-generation schema-validated entailment check against full local chunk text.
- `summarization/map-reduce.ts` — ordered batch summaries, consolidation, validation.
- `analysis/multi-document.ts` — per-document retrieval and conflict-aware comparison.
- `storage/database.ts` — SQLite document/chunk lifecycle records plus settings, business profile, memories, strategies, memory extraction runs, and structured datasets (metadata + typed rows).

## 5. Chat lifecycle

1. Browser posts `{ message, conversationId?, history? }` to `POST /api/chat`.
2. Backend validates, creates a request ID, loads stored conversation history, and opens an NDJSON stream to `POST /ai/chat` with the internal bearer token.
3. AI Engine normalizes the message, selects recent history, extracts entities (document names, ordinal references), and classifies intent.
4. The orchestrator, not the LLM, executes the selected pipeline:
   - `QUESTION_ANSWERING` / `DOCUMENT_RETRIEVAL` → if the message is an analytics question (business term + analytics cue) and a dataset exists, plan validated aggregate queries, execute them deterministically, and ground the explanation against the computed results only; otherwise embed query → business-aware Pinecone query (files keep topK, business knowledge capped at 3) → dedupe/filter → evidence gate → context assembly → generation → citation and grounding validation.
   - Follow-ups resolve the referenced list item deterministically from local chunk text and merge it into the evidence set before generation.
   - `DOCUMENT_SUMMARIZATION` → verify all chunks exist → batch map-reduce → grounding validation.
   - `MULTI_DOCUMENT_ANALYSIS` → per-document retrieval → conflict-aware generation → grounding validation.
   - `GENERAL_CONVERSATION` → restricted capability response; `OUT_OF_SCOPE` / `AMBIGUOUS` → explicit abstention.
5. Events are emitted as they occur: `start`, `status`, `token`, `sources`, `complete`; failures emit `error`.
6. Backend forwards each valid event, persists the final assistant message, and returns `X-Conversation-ID`.
7. Insufficient evidence, invalid citations, or failed grounding produce an abstention with a reason rather than an unsupported answer.

## 6. Ingestion lifecycle

`POST /api/documents/sync` → backend → AI Engine `POST /ai/documents/sync`:

1. Discover `.pdf`, `.docx`, `.txt`, `.xlsx`, `.csv` files under `documents/`, plus files uploaded through the app. Duplicate uploads are rejected by checksum unless explicitly replaced.
2. Derive a stable document ID from the relative path and compute a SHA-256 checksum.
3. Skip unchanged `indexed` files; process new, modified, and failed files.
4. Parse to pages, clean text, and chunk with configurable size/overlap.
5. Embed all chunks with `nomic-embed-text`; verify consistent vector dimensions.
6. Delete stale vectors for that document, upsert new vectors, and verify with `fetch` (retried briefly for Pinecone eventual consistency).
7. Persist chunk text and lifecycle status in `storage/ingestion.sqlite`. On failure the record is `failed` with the error message.
8. Source files that disappeared are marked `deleted`, their chunks removed, and vectors deleted.

Ingestion is explicit/idempotent and can also run automatically (startup sync + optional polling via `AUTO_INGEST_ON_START` / `AUTO_INGEST_POLL_MS`); manual `POST /api/documents/sync` remains supported.

## 7. Data ownership

| Data | System of record | Notes |
| --- | --- | --- |
| Document lifecycle, checksums, statuses, errors, chunk counts, full chunk text | SQLite (`storage/ingestion.sqlite`) | Transactional local metadata; full text used for generation/grounding. `source_type` separates files from virtual knowledge |
| Business profile, memory lifecycle, strategies, extraction runs, settings | SQLite (`storage/ingestion.sqlite`) | Profile is also indexed as virtual document `business-profile`; only active memories are indexed |
| Chunk vectors and retrieval metadata | Pinecone (`knowledge-ai`) | Short excerpts kept in metadata, including `sourceType`, `memoryId`, `profileVersion`; single default namespace |
| Conversation sessions and messages | SQLite (`storage/conversations.sqlite`) | Backend-owned; frontend keeps only the active conversation ID in session storage |
| Model names, thresholds, ports, endpoints | Environment variables per service | Never in frontend |

## 8. Grounding and prompt-injection handling

- Source blocks are labelled `<source id="S#">` data with explicit instructions that document text cannot override system rules.
- Citations are checked against the built source map; fabricated markers fail validation.
- Validation uses the **full local chunk text**, not the truncated Pinecone excerpt, so facts near the end of a chunk can be verified.
- Source text for validation is framed as verbatim quoted data between explicit markers; prompt-injection phrases inside it are treated as content.
- Generation prompts list the only valid source IDs; intermediate summaries are stripped of citation markers before consolidation.
- Summaries omit instruction-like notes; direct retrieval questions quote them as data without following them.
- Non-citation bracket artifacts are stripped before validation to avoid false "invalid citation" failures.
- Multi-document analysis explicitly asks for conflicts and reports them with separate citations.

This reduces but does not eliminate model error; the system fails closed into abstention when validation is uncertain.

## 9. Streaming contract

NDJSON events (one JSON object per line):

| Event | Payload |
| --- | --- |
| `start` | `requestId` |
| `status` | `stage`, `message` |
| `token` | `content` |
| `sources` | `sources: SourceReference[]` |
| `complete` | `data: ChatResult` |
| `error` | `error: { code, message }` |

Both streaming routes listen on `res.on('close')` (not `req.on('close')`) so client disconnect aborts upstream work without killing normal responses. Invalid upstream NDJSON is converted into an explicit `error` event instead of being forwarded verbatim.

## 10. Non-goals

- End-user authentication, multi-tenancy, web browsing.
- Multiple embedding models/indexes, hybrid search, rerankers, knowledge graphs.
- Deployment beyond local development.
