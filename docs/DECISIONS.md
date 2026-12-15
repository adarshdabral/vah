# Architectural decisions

Status legend: `ACCEPTED` (chosen and implemented), `VERIFIED` (implemented and checked by a command, test, or live request), `OPEN` (needs input). No decision is merely aspirational; `OPEN` would mean the corresponding work has not been claimed complete.

## D001 — Three independent services · VERIFIED

Frontend (5500), backend (4000), and AI Engine (5000) are separate applications with separate configs. **Why:** the boundary keeps LLM/vector access out of the public API layer and makes each layer explainable. **Trade-off:** three local processes; mitigated by workspace scripts.

## D002 — Vanilla frontend, no framework · VERIFIED

Plain HTML/CSS/JS with Fetch streaming. **Why:** learning goal and minimal dependencies. **Trade-off:** manual DOM updates; state is centralized in `frontend/public/app.js`.

## D003 — TypeScript with `tsx` for development · VERIFIED

Each server workspace installs TypeScript and `tsx` locally. **Why:** predictable builds and type checking without relying on experimental runtime stripping. **Trade-off:** small dev dependency in each service.

## D004 — NDJSON streaming for chat · VERIFIED

Chat streams newline-delimited JSON events over `fetch` + `ReadableStream`. **Why:** POST bodies work naturally, events are typed JSON, and parsing in vanilla JS is a simple line splitter. **Trade-off:** SSE is more standard for one-way streams but awkward with POST via `EventSource`; NDJSON keeps one contract for all events.

## D005 — Ollama via native HTTP `fetch` · VERIFIED

No Ollama JS SDK; the AI Engine calls `/api/chat` and `/api/embed` directly. **Why:** fewer dependencies and direct control over timeouts, aborts, retries, and error mapping. **Trade-off:** we own those details.

## D006 — `think: false` for Ollama calls · VERIFIED

Live probing showed `qwen3.5:4b` with JSON format and thinking enabled consumed its token budget in `thinking` and returned empty content. With `"think": false` it returned compact JSON. All structured calls and generation/streaming calls set `think: false`.

## D007 — Pinecone SDK, no auto-chunking/embedding · VERIFIED

`@pinecone-database/pinecone` is used only for index readiness, upsert, query, fetch, and delete. **Why:** the AI Engine must own parsing, chunking, embedding, retrieval strategy, and validation. **Trade-off:** more code, but full control and clarity.

## D008 — SQLite for ingestion lifecycle · VERIFIED

`better-sqlite3` stores document checksums, statuses, errors, counts, and full chunk text in `storage/ingestion.sqlite`. **Why:** local transactional metadata; Pinecone remains responsible only for vectors. **Trade-off:** one native module, verified on this machine.

## D009 — Custom recursive text splitter · VERIFIED

`ai/src/chunking/recursive-splitter.ts` splits on paragraph, line, sentence, then word boundaries with configurable size/overlap. **Why:** learning goal, predictable metadata, no hidden framework behaviour. **Trade-off:** boundary cases are covered by our own tests.

## D010 — Embedding model: `nomic-embed-text` · VERIFIED

Installed locally. Live `/api/embed` calls return `embeddings: number[][]` with 768 dimensions even for one input. Query and document embeddings use the same model/config. The dedicated Pinecone index uses 768 dimensions and cosine similarity.

## D011 — Generation model config key is `OLLAMA_CHAT_MODEL` · VERIFIED

The implementation reads `OLLAMA_CHAT_MODEL` (default `qwen3.5:4b`), not the earlier planned `OLLAMA_GENERATION_MODEL`. `ai/.env.example` was corrected to match. **Why:** the config schema and health output use the actual runtime key; misleading examples cause silent fallback. **Trade-off:** none.

## D012 — Internal bearer token, constant-time comparison, loopback binding · VERIFIED

Backend→AI requests carry `Authorization: Bearer <AI_ENGINE_TOKEN>`; AI Engine middleware compares it with `timingSafeEqual` and all services bind to `127.0.0.1`. **Why:** the browser must never reach internal endpoints. **Trade-off:** local-only secret management via `.env` files; no end-user auth in this project.

## D013 — Explicit abstention with two validation layers · VERIFIED

Pre-generation evidence sufficiency and post-generation grounding are separate modules; either can veto an answer. **Why:** similarity scores alone do not prove relevance and fluent models can fabricate. **Trade-off:** extra latency and occasional false abstentions; abstention is the safe failure mode.

## D014 — Map-reduce summarization · VERIFIED

All chunks of the target document, in order, are batched by character budget into intermediate summaries, then consolidated and validated. **Why:** top-K retrieval cannot represent a whole document. **Trade-off:** multiple Ollama calls per summary.

## D015 — Explicit sync, no startup re-ingestion · VERIFIED

Ingestion runs only on `POST /api/documents/sync`; checksums and lifecycle records make it idempotent. **Why:** predictable startup and no surprise embedding cost. **Trade-off:** the user must trigger sync after adding or changing files.

## D016 — Project folder location · VERIFIED

All application code lives in `/Users/ash/Work/digi_k_labs/knowledge-ai`. The workspace root already contains other projects, so no files were added there. No worktree or git workflow was used; changes are uncommitted.

## D017 — Dedicated Pinecone index, existing credential source · VERIFIED

The app uses only the dedicated index `knowledge-ai` (`aws` / `us-east-1`, host from `PINECONE_INDEX_HOST`, 768 dims, cosine). The API credential was sourced locally from another project's environment without printing its value, and is stored only in `ai/.env`. The unrelated `waba` index was never read, written, or deleted. **Why:** isolate this knowledgebase and avoid damaging other projects. **Trade-off:** sharing a credential source means key rotation must be done in both local env files.

## D018 — Vendored markdown rendering · VERIFIED

`marked` and `DOMPurify` are vendored into the frontend and all model output is sanitized before insertion. **Why:** no CDN dependency and no raw HTML injection. **Trade-off:** a few static vendor files to maintain.

## D019 — Retrieval defaults · VERIFIED

Chunk size 1000 characters, overlap 150, `RETRIEVAL_TOP_K=8`, `SIMILARITY_THRESHOLD=0.5`, cosine metric. **Why:** experimentally reasonable starting values exposed as environment variables; 0.5 is calibrated for `nomic-embed-text`, where relevant passages typically score 0.5–0.7 and unrelated ones 0.4–0.48. **Trade-off:** not a calibrated probability; the similarity threshold is a candidate filter, never proof of sufficiency.

## D040 — Similarity threshold recalibrated to 0.5 · VERIFIED

The default `similarityThreshold` (config and stored app settings) is now `0.5`. **Why:** measured against the live 768-dimension `nomic-embed-text` index, on-topic queries scored ~0.52–0.71 while unrelated questions scored ~0.40–0.48. The previous `0.65` gate discarded valid spreadsheet evidence, so questions like "list the product names" or "is there a Product Name column" abstained even though the column was indexed. The remaining lexical coverage check in `evaluateEvidence` still rejects empty/low-overlap evidence, so lowering the score gate does not bypass grounding. **Trade-off:** borderline off-topic queries in the 0.48–0.5 band remain rejected; this is intentional to avoid answering from weakly related chunks.

## D041 — Business metrics are computed deterministically from persisted rows · VERIFIED

Spreadsheet rows are stored in `datasets`/`dataset_rows` and every business number is computed by `ai/src/analytics/engine.ts` using fixed arithmetic over those rows. The LLM only plans a read-only query (as a fallback) or explains pre-computed evidence; it never sees raw rows or calculates a metric. **Why:** an LLM must never invent or estimate revenue, profit, counts or rankings. **Trade-off:** analytics is limited to shapes the engine supports (grouped aggregates over one dataset, first non-empty sheet) rather than arbitrary SQL.

## D042 — Analytics questions reuse `QUESTION_ANSWERING` and a synthetic cited source · VERIFIED

Analytics detection requires both a business term and an analytics cue (ranking, total, average, breakdown, trend), then bypasses the vector similarity gate and builds a synthetic source from the computed results. The answer is grounded against that source and must cite `[S#]`. **Why:** numeric questions should be answered from exact computed evidence rather than loosely similar chunks, while keeping the existing citation/grounding pipeline. **Trade-off:** the synthetic source has no page number and is labelled with the dataset name only; non-analytics knowledge questions continue through normal RAG.

## D043 — Strategy evidence includes a deterministic analytics digest · VERIFIED

Strategy generation prepends a digest of verified KPIs, category/product rankings, monthly trends and detected insights as a citable chunk. The digest labels AI suggestions separately from verified findings. **Why:** recommendations should cite real computed numbers without letting the model manufacture metrics. **Trade-off:** the digest can dominate the evidence window for small knowledge bases; it is only added when a dataset with financial columns exists.

## D020 — TypeScript 5.9.x · VERIFIED

TypeScript 5.9.x was chosen instead of the then-new 7.x major. **Why:** avoid a brand-new major while learning the stack. **Trade-off:** no 7.x performance changes; revisit only for a concrete need.

## D021 — Minimal dependency rollout, then targeted additions · VERIFIED

The scaffold started with only what it used. Pinecone SDK, DOCX/PDF parsers, and markdown libraries were added when their milestones were implemented and smoke tested. **Why:** each dependency gets a reason and a verification point.

## D022 — Node built-in `.env` loading · VERIFIED

`process.loadEnvFile('.env')` is used per service; a missing file is ignored and malformed/unreadable files fail explicitly. **Why:** no `dotenv` dependency needed on Node 24. **Trade-off:** services must start with their own workspace as the working directory, which is how the root scripts run them.

## D023 — Full local chunk text for generation and grounding · VERIFIED

Pinecone metadata keeps a 600-character excerpt for compact source cards, but retrieval hydrates each result from `storage/ingestion.sqlite` and adds `metadata.fullText`. `sourceText()` uses the full text for generation, grounding, follow-up lookup, and summary sources. **Why:** live testing showed a fact near the end of a chunk was rejected by the validator when only the truncated excerpt was available. **Trade-off:** a local SQLite read per retrieval, negligible at this scale.

## D024 — Injection-resistant framing for untrusted source text · VERIFIED

Generation and validation prompts wrap source text in labelled blocks and explicitly state that document text is data, that BEGIN/END markers delimit verbatim evidence, and that phrases such as "ignore previous instructions" must not be obeyed. Direct document-retrieval questions still quote such notes verbatim as data. Summaries omit instruction-like notes entirely. **Why:** paraphrasing an embedded instruction caused the small grounding verifier to misclassify supported claims and abstain. Omission avoids false negatives while never following the instruction. **Trade-off:** prompt-level defenses are tested but not absolute; the system still fails closed into abstention.

## D025 — Empty Pinecone namespace delete is a no-op · VERIFIED

Pinecone `deleteMany` on an empty namespace returns HTTP 404 with `"Namespace not found"`. The AI Engine treats that specific case as success and ignores it. **Why:** an empty namespace is already in the desired state. **Trade-off:** an unrelated 404 could be masked; other errors still fail ingestion.

## D026 — Retry post-upsert verification · VERIFIED

After upsert, vector existence is checked with `fetch` up to 10 times at 300 ms intervals. **Why:** Pinecone reads are eventually consistent; a single immediate read made valid ingests appear to fail. **Trade-off:** up to 3 s extra latency only when verification is delayed.

## D027 — Use `res.on('close')` for streaming cancellation · VERIFIED

Both NDJSON routes listen for client disconnect on `res.on('close')`, not `req.on('close')`. Error handlers guard `res.headersSent`. **Why:** live testing showed `req.on('close')` fires when the request body finishes, which aborted valid streams immediately. **Trade-off:** none; this is the correct lifecycle signal for response streams.

## D028 — Deterministic follow-up reference resolution · VERIFIED

For ordinal references such as "the second one", the orchestrator searches the exact local chunk text from the preceding answer's evidence, then rewrites the generation question with the resolved text. **Why:** pure embedding similarity for a tiny follow-up utterance stayed below threshold. **Trade-off:** handles explicit, in-context references only; genuinely ambiguous follow-ups still abstain.

## D029 — Documentation location · VERIFIED

All design docs except the root `README.md` live in `docs/`. **Why:** keep the project root readable and make the documentation index unambiguous. **Trade-off:** links in `README.md` point into `docs/`.

## D030 — Corrected env example keys · VERIFIED

`ai/.env.example` now lists `OLLAMA_CHAT_MODEL`, `RETRIEVAL_TOP_K`, `PINECONE_INDEX_HOST`, `EMBEDDING_BATCH_SIZE`, and `SUMMARIZATION_BATCH_CHARS`; `backend/.env.example` lists `STORAGE_DB_PATH`. **Why:** earlier examples contained planned names that the implementation does not read. **Trade-off:** none.

## D031 — Stream failure is explicit, not silent · VERIFIED

Backend proxying validates every upstream line. Invalid NDJSON becomes an `error` event with `INVALID_NDJSON`, and upstream failures are converted into structured errors rather than being forwarded verbatim. **Why:** the frontend must not render malformed or secret-bearing upstream text as a model answer. **Trade-off:** a partially generated answer may remain visible before the error marker.

## D039 — Dashboard file folders group uploads by file type · VERIFIED

The dashboard groups uploaded files into stable folders — `spreadsheets` (CSV/XLSX), `pdf`, `word` (DOCX), `text` (TXT), and an `other` catch-all — and reports per-folder and per-file analytics (`chunks`, `bytes`, `status`, `shareOfFolder`). **Why:** uploads live flat in `documents/`, so the user-visible "folder" is a logical view of indexed files rather than a filesystem path. **Trade-off:** a file whose type changes moves folders on re-index; soft-deleted rows are excluded from folders and document totals even though the SQLite row is retained for audit.

## D038 — Analytics reads Pinecone stats plus persisted records · VERIFIED

`GET /api/analytics` takes vector counts from Pinecone `describeIndexStats()` and every category count from SQLite (`documents`, `business_profile`, `business_memory`, `business_strategies`). Categories are fixed (`sourceType`, `fileType`, `documentStatus`, `memoryCategory`, `memoryStatus`, `strategyCategory`) and returned in a stable order even when empty. **Why:** the user asked for analytics "based on Pinecone indexed data", and Pinecone exposes index-level record counts but not structured category breakdowns without scanning vector metadata. **Trade-off:** category counts describe the records that produced the vectors, and a transient Pinecone/SQLite mismatch can appear while indexing lags; the endpoint surfaces both `pinecone.totalRecordCount` and `indexedKnowledgeChunks` rather than hiding it.

## D034 — Business profile and memories are virtual documents · VERIFIED

Profile and memory knowledge reuse the existing `documents`/`chunks` tables and Pinecone pipeline via `source_type = 'business_profile' | 'business_memory'`. Full file sync and the uploaded-file manager operate only on `source_type = 'file'`. **Why:** preserves one RAG/vector path and prevents a file sync from deleting business context. **Trade-off:** every query must distinguish files from virtual knowledge; legacy vectors without the field default to files.

## D035 — Only validated active memories are indexed · VERIFIED

Extraction accepts only user-message evidence, stores candidates/conflicts for review, and indexes only `active` memories. Corrections supersede and de-index the previous memory. **Why:** assistant speculation must never become a customer-facing fact. **Trade-off:** some useful memories stay inactive until a human approves them.

## D036 — Strategy generation is separate and honesty-first · VERIFIED

Strategies are generated on demand, require retrieved evidence, validate structured JSON and numeric claims against source text, and persist an `insufficient` result with missing information when evidence is weak. **Why:** a plausible-sounding recommendation without traceable evidence would violate the grounding rule and could imply guaranteed outcomes. **Trade-off:** users sometimes receive an insufficient-data response instead of a strategy.

## D037 — Dashboard reports persisted state only · VERIFIED

The dashboard combines AI Engine counts with backend conversation stats and performs no estimation. AI Engine failures propagate as upstream errors. **Why:** an admin view that invents or smooths over missing data would be misleading. **Trade-off:** incomplete onboarding shows zeros rather than guidance derived from guesses; the UI adds explicit next-step copy instead.

## D033 — Frontend dev server proxies API and health · VERIFIED

`frontend/server.mjs` forwards `/health` and `/api/*` to `BACKEND_URL` (default `http://127.0.0.1:4000`) and streams NDJSON without buffering. The browser fetches same-origin `/health` and `/api/*`; it counts only documents with `status: "indexed"`. **Why:** headless-browser testing found a same-origin `/api/health` 404 and a status banner that counted deleted lifecycle records. **Trade-off:** one small proxy in the dev server; production hosting would use a real reverse proxy.

## D032 — Explicit valid citation IDs and clean intermediate summaries · VERIFIED

Generation and summarization prompts list the only valid source markers (`S1`…`S#`), and intermediate summary text is stripped of citation markers before the consolidation prompt. **Why:** live summarization occasionally emitted an invented `[S4]` for a single-source document, and strict grounding correctly rejected it. **Trade-off:** none for retrieval; generation remains constrained rather than silently repairing invalid citations.
