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

Chunk size 1000 characters, overlap 150, `RETRIEVAL_TOP_K=8`, `SIMILARITY_THRESHOLD=0.65`, cosine metric. **Why:** experimentally reasonable starting values exposed as environment variables. **Trade-off:** not a calibrated probability; the similarity threshold is a candidate filter, never proof of sufficiency.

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

## D033 — Frontend dev server proxies API and health · VERIFIED

`frontend/server.mjs` forwards `/health` and `/api/*` to `BACKEND_URL` (default `http://127.0.0.1:4000`) and streams NDJSON without buffering. The browser fetches same-origin `/health` and `/api/*`; it counts only documents with `status: "indexed"`. **Why:** headless-browser testing found a same-origin `/api/health` 404 and a status banner that counted deleted lifecycle records. **Trade-off:** one small proxy in the dev server; production hosting would use a real reverse proxy.

## D032 — Explicit valid citation IDs and clean intermediate summaries · VERIFIED

Generation and summarization prompts list the only valid source markers (`S1`…`S#`), and intermediate summary text is stripped of citation markers before the consolidation prompt. **Why:** live summarization occasionally emitted an invented `[S4]` for a single-source document, and strict grounding correctly rejected it. **Trade-off:** none for retrieval; generation remains constrained rather than silently repairing invalid citations.
