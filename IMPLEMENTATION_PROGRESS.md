# Implementation Progress — E-commerce AI Business Assistant

Status: complete
Started: 2026-12-11
Completed: 2026-12-11

## Baseline

- `npm test`: backend 13 passed, AI Engine 48 passed (61 total).
- `npm run typecheck`: clean.
- `npm run build`: clean.

## Phases

- [x] Phase 1 — CSV parser, shared spreadsheet ingestion, multi-file upload, duplicate detection, source-type migration
  - Shared CSV/XLSX spreadsheet parser, `.csv` registered.
  - Reusable ingestion core + `ingestVirtualDocument`.
  - Full sync restricted to `sourceType = file` records.
  - Pinecone metadata carries `sourceType` and future business fields; optional query filter.
  - Upload duplicate detection (checksum) + explicit `replace`; file-only listing.
  - Tests: CSV parsing, XLSX regression, multi-file upload, duplicate/replace, sync preserving virtual docs.
- [x] Phase 2 — Business profile persistence, onboarding, virtual profile ingestion
  - `ai/src/business/profile.ts`: 10 fields, partial merge, completeness, labelled pages.
  - Virtual document id `business-profile`, versioned, indexed in the existing pipeline.
  - `GET/PUT/DELETE /ai/business/profile`; backend proxy `/api/business/profile`.
  - Tests: completeness, partial updates, clearing, deletion/de-indexing.
- [x] Phase 3 — Conversation memory extraction, validation, indexing and management
  - `ai/src/memory/extractor.ts`: strict JSON schema, user-message-only evidence guard.
  - `ai/src/memory/service.ts`: exact dedupe, Jaccard contradiction detection, explicit
    correction supersede/de-index, active auto-activation at >= 0.8, candidate/conflict
    statuses, idempotent extraction runs.
  - `POST /ai/memory/analyze`, list/get/patch/delete; backend proxy `/api/memory`.
  - Backend chat triggers fire-and-forget analysis after the assistant message persists,
    guarded by optional `MEMORY_EXTRACTION_ENABLED` (default true).
  - Tests: speculation rejection, dedupe, contradictions, corrections, admin flows.
- [x] Phase 4 — Business-aware retrieval and source labels
  - `retrieveBusinessAware` gives files the full topK and caps business knowledge at 3.
  - Source kind labels in the generation prompt and `SourceReference.sourceType`.
  - Summarisation/multi-document restricted to files; business-only Q&A still works.
  - Health `indexedDocuments` counts files only.
  - Tests: priority ordering, legacy-vector fallback, existing retriever/context suites.
- [x] Phase 5 — Strategy generator, validation and persistence
  - Five categories, retrieval/evidence gathering, sufficiency evaluation.
  - Structured LLM output validation and numeric-claim source validation.
  - Insufficient-evidence results are persisted with `missingInformation`.
  - `GET/POST /ai/strategies`, get/delete; backend proxy `/api/strategies`.
  - Tests: five categories, sufficient generation, fabricated-number rejection,
    honest insufficient data, persistence/history/deletion.
- [x] Phase 6 — Dashboard aggregation and frontend integration
  - `GET /ai/dashboard` aggregates persisted profile/document/memory/strategy state only.
  - Backend `GET /api/dashboard` merges knowledge state with `ConversationStore.stats()`.
  - Frontend nav and workspaces for Chat, Dashboard, Business, Memories, Strategies.
  - Business profile form with completeness, save/delete and indexing feedback.
  - Memory filters, approve/reject/edit/delete actions; strategy category/focus generation and history.
  - Multi-file upload and drag/drop reuse the sequential upload + 409 duplicate-replace flow.
  - Tests: dashboard counts/empty state, virtual documents excluded from file counts, backend merge/error propagation.
- [x] Phase 7 — Regression tests, documentation and final verification
  - Added regression tests for source kind labels, `SourceReference.sourceType`, legacy-vector fallback,
    asynchronous memory trigger, disabled-memory guard, and backend conversation stats.
  - Updated `README.md`, `docs/API_CONTRACTS.md`, `docs/DATABASE_GUIDE.md`, `docs/RAG_GUIDE.md`,
    and `docs/ARCHITECTURE.md` for the new flows.
  - Final verification: `npm test` 92 passing (17 backend, 75 AI Engine); `npm run typecheck` clean;
    `npm run build` clean; `node --check frontend/public/app.js` clean.
- [x] Phase 8 — Categorised analytics dashboard
  - Added `VectorStore.stats()` backed by Pinecone `describeIndexStats()`.
  - New `GET /ai/analytics` + backend `GET /api/analytics` returning stable categories for source type,
    file type, document status, memory category/status, strategy category, and top documents by chunks.
  - Frontend **Analytics** workspace with summary cards and per-category bar charts.
  - Tests: category aggregation/zero-state in the AI Engine, proxy forwarding and upstream errors in the backend.
- [x] Phase 9 — Dashboard file folders with per-file analytics
  - Added `analytics/folders.ts` (`buildDocumentFolders`) grouping uploads into stable type folders
    (Spreadsheets, PDF documents, Word documents, Text files, Other files).
  - `GET /ai/dashboard` now returns `knowledge.folders`; soft-deleted rows are excluded from document
    totals and folder listings while remaining in SQLite for audit.
  - Frontend dashboard renders a **File folders** section with per-folder totals and per-file bars
    (chunks, status, size, share of folder).
  - Tests: folder grouping, ordering, per-file `shareOfFolder`, deleted-row exclusion and empty state.
  - Verification: `npm test` 98 passing (19 backend, 79 AI Engine); typecheck, build and frontend checks clean.
- [x] Phase 10 — Retrieval threshold calibration
  - Live probes showed `nomic-embed-text` scores on-topic spreadsheet queries at ~0.52–0.71 and unrelated
    questions at ~0.40–0.48, so the `0.65` similarity gate discarded valid chunks and the assistant abstained.
  - Lowered the default and stored `similarityThreshold` to `0.5` (`config.ts`, `DEFAULT_APP_SETTINGS`,
    `.env`, `.env.example`); documented as D040.
  - Regression test accepts a realistic 0.55 on-topic score while the lexical coverage gate still rejects
    empty/off-topic evidence. Live chat now answers "is there a Product Name column" and "list the product
    names" with citations; "what is the capital of France" still abstains.
- [x] Phase 11 — Deterministic e-commerce analytics, insights, dashboard and grounded chat
  - New `datasets`/`dataset_rows` SQLite tables linked to `documents`; the first non-empty sheet of each
    CSV/XLSX is parsed into typed rows and backfilled for already-indexed files.
  - `ai/src/analytics/engine.ts`: deterministic column resolution, validated aggregate queries
    (`sum/avg/min/max/count/count_distinct`, filters, sort, limit), KPI summary, monthly trends, verified
    insights and clearly-labelled suggested focus.
  - `ai/src/analytics/planner.ts`: analytics-question detection plus heuristic multi-part planning, monthly
    trend plans, and a validated LLM fallback that is executed before use. Analytics questions reuse
    `QUESTION_ANSWERING` and bypass the vector gate.
  - `ai/src/analytics/response.ts`: computed evidence is passed to the LLM as the only citable source, so
    numbers are quoted, never invented. `ai/src/analytics/digest.ts` adds a verified analytics digest to
    strategy evidence.
  - APIs: `GET /ai/insights`, `POST /ai/insights/query`, proxied as `/api/insights` and
    `/api/insights/query`; unsafe or unknown columns return `INVALID_ANALYTICS_QUERY`.
  - Dashboard: KPI cards, category/product bar charts, monthly revenue chart, verified insight cards and
    suggestion cards refresh on each dashboard load after ingestion.
  - Tests: parser/schema/store, KPI and query correctness, validation rejections, trend/insight generation,
    planner detection and multi-part planning, API proxies and the full dashboard view.
  - Verification: `npm test` 109 passing (19 backend, 90 AI Engine); typecheck, build and frontend syntax
    checks clean. Live analytics values and the multi-part chat answer matched the computed results.

## Continuation notes

- New AI Engine routes are registered in `ai/src/app.ts`; new backend routes in `backend/src/app.ts`.
- Virtual knowledge documents are stored in the existing `documents`/`chunks` tables with `sourceType`
  values `business_profile` and `business_memory`; full file sync only deletes `sourceType = 'file'`.
- Business profile and memory indexing are best-effort: persistence succeeds even when Pinecone indexing
  fails, and the API returns `indexing.indexed: false` with an error.
- Memory extraction runs asynchronously via `setImmediate` after a completed chat; it is idempotent per
  assistant message and can be disabled with backend `MEMORY_EXTRACTION_ENABLED=false`.
- Strategy generation is separate from chat. It persists honest `insufficient` results instead of
  fabricating recommendations, and rejects numeric claims absent from cited sources.
- Dashboard values are read from persisted state only; no estimation or synthetic counts.
- Analytics metrics are computed deterministically from `dataset_rows`; the LLM only plans/explains and
  never computes a number. Analytics chat answers are grounded against a synthetic computed-results source.
- Structured analytics currently uses the first non-empty sheet of each spreadsheet; multi-sheet analytics
  and joins across datasets are out of scope.
- Frontend is still vanilla HTML/CSS/JS on port 5500 and talks only to the backend.

## Verification summary

- Baseline: backend 13 + AI Engine 48 = 61 tests passing.
- Final: backend 19 + AI Engine 90 = 109 tests passing (Phases 1–11).
- Typecheck and build are clean.
- Changes are uncommitted; no commit/push was performed.

## Live analytics verification (2026-12-11, local Ollama + Pinecone)

- `POST /api/documents/sync` backfilled the existing `ecommerce_dummy_300_orders.xlsx` into one dataset
  (`row_count = 300`) with 300 `dataset_rows`.
- `GET /api/insights` returned revenue `784065.05`, profit `343420.05`, `300` orders, AOV `2613.55`,
  margin `43.8%`, `18` products, `30` customers, `7` categories and the `2025-01-02`–`2026-11-10` range.
- Top category Electronics: revenue `273274.5`, profit `99274.5`, `54` orders. Top product Smart Watch:
  revenue `154830.75`, profit `53780.75`, `24` orders.
- `POST /api/insights/query` matched those values for validated queries and returned
  `INVALID_ANALYTICS_QUERY` for unknown columns.
- Chat question "Which is the highest selling catogry also tell most profitable catogry. Also tell me the
  highest selling product and most profitable product of them" was planned into four heuristic queries and
  answered: Electronics highest-selling category (54 orders) and most profitable category (`99274.5`);
  Smart Watch highest-selling product (24 orders) and most profitable product (`53780.75`), all citing `[S1]`.
- Probe conversations created for these checks were deleted afterwards.

## Live smoke test (2026-12-11, local Ollama + Pinecone)

Ran the built services (`:5000`, `:4000`, `:5500`) against the real `ai/.env` and `backend/.env`:

- `GET /health` on all services and `GET /api/dashboard`, `/api/business/profile`, `/api/memory`,
  `/api/strategies`, `/api/documents` returned the documented shapes.
- `PUT /api/business/profile` persisted partial data, reported 30% completeness and indexed the virtual
  `business-profile` document; the dashboard showed `configured: true`, `indexed: true`.
- Grounded chat over `ecommerce_dummy_300_orders.xlsx` returned citations, `grounded: true`, and sources
  labelled `sourceType: "file"`.
- Memory extraction ran for that answer and correctly persisted nothing (no validated user-stated facts).
- `POST /api/strategies/generate` returned an honest `insufficient` result without a focus, and a
  `sufficient` result with traceable `S1` evidence when focused on the spreadsheet data.
- Cleanup: test profile deleted (virtual document de-indexed), test conversation and strategies deleted,
  extraction-run row removed. Services were then stopped, restoring the pre-test state.
- The suite was re-run after the final frontend wording change; 92 tests, typecheck and build remain green.
- Dashboard folder analytics verified live: `GET /api/dashboard` returned three folders (Spreadsheets 1,
  PDF documents 2, Text files 3) with per-file chunk counts and `shareOfFolder`, excluding the soft-deleted
  `temp-reindex-test.txt`; the same payload was served through the frontend `:5500` proxy.

## Demo data

Seeded on 2026-12-11 for local demos (all through the normal APIs except the three memory rows, which were inserted then activated through `PATCH /api/memory/:id`):

- Business profile: "NovaMart Retail" with all 10 fields (100% completeness), indexed as `business-profile`.
- Memories: 2 active (category/revenue fact, repeat-purchase goal) and 1 candidate (discount/channel risk) pending review.
- Strategies: one sufficient strategy in each of the five categories, generated from the 300-order spreadsheet.
- The profile is retrievable in chat: a smoke question about the business returned `sourceType: "business_profile"` with a grounded answer.

## Known limitations

- Memory analysis and strategy generation depend on the local model and may produce candidates that
  require human review; this is deliberate.
- Profile/memory indexing failures do not fail the save, so the UI reports a non-indexed state.
- Pinecone is eventually consistent; re-indexing can briefly lag behind SQLite state.
- The app remains local-development only: loopback binding, no end-user authentication or tenancy.
- Analytics category counts come from the SQLite records that produced the vectors; Pinecone record totals are
  read live and may briefly differ while indexing lags.
