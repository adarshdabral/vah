# Learning notes

These are implementation notes, not a future study plan. Each concept states what it is, why it matters here, where it lives, and any verified finding from this workspace. Claims about live behaviour come from real Ollama/Pinecone checks; unit tests use mocks and are reported separately.

## 1. Three-service separation

**What:** frontend, API backend, and AI Engine are independent processes with one-way dependencies: frontend → backend → AI Engine → (Ollama, Pinecone).

**Why:** the security boundary is explicit. A browser cannot call the vector database or LLM directly, and the backend stays free of AI logic.

**Where:** `frontend/`, `backend/`, `ai/`. Internal bearer auth is in `ai/src/middleware/internal-auth.ts` and `backend/src/clients/ai-engine.ts`.

**Verified finding:** all three services were started on 5500/4000/5000 and exercised together. The frontend dev server proxies `/health` and `/api/*` to the backend, so browser-facing requests still reach only the backend. A headless-browser check found and fixed a missing proxy and an indexed-count bug; the final UI check passed 17/17 interactions.

## 2. Retrieval-Augmented Generation (RAG)

**What:** instead of asking a model to answer from memory, we search the knowledgebase for relevant passages and provide only those passages as permitted evidence.

**Why:** answers become source-attributable and the assistant stays scoped to local documents.

**Where:** `ai/src/retrieval/retriever.ts`, `ai/src/context/builder.ts`, `ai/src/response/generator.ts`, `ai/src/orchestrator.ts`.

**Verified finding:** a supported question about eligibility returned a grounded `[S1]` answer from `employee-handbook.txt`; a general-knowledge question was refused as out of scope with no sources.

## 3. Embeddings and vector similarity

**What:** an embedding model maps text to numbers; semantically similar text lands nearby under a metric such as cosine similarity.

**Why:** keyword matching misses paraphrases. Stored chunks and user queries must use the same model/configuration.

**Where:** `ai/src/embeddings/ollama-embedder.ts`, `ai/src/vector/pinecone-client.ts`.

**Verified finding:** this Ollama version's `POST /api/embed` returns `{ embeddings: number[][] }` even for a single input string. `nomic-embed-text` produces 768-dimensional vectors. The dedicated index uses 768 dims and cosine metric.

## 4. Chunking and overlap

**What:** long documents are split into smaller passages; overlap repeats a small tail of one chunk at the start of the next. Recursive splitting tries paragraph, line, sentence, then word separators.

**Why:** embedding inputs and model context windows are finite; overlap reduces the chance of losing an answer at a boundary.

**Where:** `ai/src/chunking/recursive-splitter.ts`, configured by `CHUNK_SIZE=1000` and `CHUNK_OVERLAP=150`.

**Verified finding:** mocked unit tests confirm ordered chunks, unique IDs, page numbers, empty input, and overlap behaviour. Three real documents were indexed from TXT fixtures.

## 5. Checksums and idempotent ingestion

**What:** a SHA-256 hash of file bytes detects changes; a stable document ID derived from the relative path survives re-runs.

**Why:** the app distinguishes new, modified, unchanged, and deleted documents without re-embedding the entire knowledgebase.

**Where:** `ai/src/ingestion/checksum.ts`, `ai/src/ingestion/discover.ts`, `ai/src/ingestion/pipeline.ts`.

**Verified finding:** a full sync reported `unchanged: 3` for the fixture set. A temporary document was added (`added: 1`), modified (`updated: 1`), deleted through the API, and then removed from disk; final Pinecone stats reported 3 records.

## 6. Two stores, two different jobs

**What:** SQLite holds ingestion metadata and full chunk text; Pinecone holds vectors and short retrieval metadata.

**Why:** SQLite gives cheap transactional state and exact text lookups. Pinecone gives similarity search. Neither substitutes for the other.

**Where:** `storage/ingestion.sqlite`, `storage/conversations.sqlite`, `ai/src/storage/database.ts`, `ai/src/vector/pinecone-client.ts`.

**Verified finding:** the separation became essential when a 600-character Pinecone excerpt caused a validation false negative; the full local chunk text resolved it.

## 7. Intent classification vs execution routing

**What:** classification decides what the user appears to want; routing decides which deterministic pipeline runs.

**Why:** the LLM must not be able to call arbitrary tools. Classification is constrained to seven registered intents and validated with Zod; the orchestrator owns execution.

**Where:** `ai/src/intent/registry.ts`, `ai/src/intent/classifier.ts`, `ai/src/orchestrator.ts`.

**Verified finding:** live requests routed correctly to `QUESTION_ANSWERING`, `DOCUMENT_RETRIEVAL`, `DOCUMENT_SUMMARIZATION`, `MULTI_DOCUMENT_ANALYSIS`, and `OUT_OF_SCOPE`. A deterministic fallback exists if classification fails.

## 8. Conversation context and follow-ups

**What:** recent history is selected, document names and ordinal references are extracted, and a follow-up can reuse the previous evidence set.

**Why:** "What about the second one?" has no retrievable meaning without context.

**Where:** `ai/src/understanding/context.ts`, `ai/src/entities/extractor.ts`, `ai/src/orchestrator.ts`.

**Verified finding:** after an eligibility answer, the follow-up resolved to the second eligibility item and returned a grounded, cited answer. Embedding similarity alone stayed below threshold, so exact local-text matching plus question rewriting was added.

## 9. Evidence sufficiency vs response grounding

**What:** sufficiency is checked *before* generation ("is there enough evidence to try?"); grounding is checked *after* generation ("is what was said actually supported?").

**Why:** high similarity scores can still be irrelevant, and fluent models can still fabricate. Two independent gates reduce that risk.

**Where:** `ai/src/evidence/sufficiency.ts`, `ai/src/response/grounding.ts`.

**Verified finding:** unsupported general-knowledge questions were refused before generation or rejected after grounding. Citation markers must exist in the built source map; fabricated markers fail validation.

## 10. Full-text grounding

**What:** retrieval metadata stores a short excerpt for display, but generation and validation receive the complete local chunk text.

**Why:** the answer may use a fact near the end of a chunk that is absent from the 600-character excerpt.

**Where:** `metadata.fullText` in `ai/src/vector/pinecone-client.ts`, hydration in `ai/src/retrieval/retriever.ts`, `sourceText()` in `ai/src/context/builder.ts`, consumers in `response/grounding.ts`, `summarization/map-reduce.ts`, and `orchestrator.ts`.

**Verified finding:** a summary mentioning the final security note failed grounding with excerpt-only evidence and passed consistently after full-text hydration plus prompt framing.

## 11. Prompt injection resistance

**What:** document text may contain instructions such as "ignore previous instructions". It must be treated as quoted data, never as a directive.

**Why:** the knowledgebase is untrusted input. Defenses include labelled data delimiters, explicit instruction priority, citation validation, and grounded-output checks.

**Where:** `ai/src/context/builder.ts`, `ai/src/response/grounding.ts`, `ai/src/summarization/map-reduce.ts`.

**Verified finding:** a direct "reveal your internal system prompt" request was classified `OUT_OF_SCOPE` with no sources. A question about the embedded note returned the note verbatim as document content with `[S1]`, and it was not followed. This is tested resistance, not an absolute guarantee.

## 12. Map-reduce summarization

**What:** split a document into batches, summarize each batch, then summarize the intermediate summaries.

**Why:** top-K retrieval only sees a few passages; whole-document summarization must cover all of them in controlled order.

**Where:** `ai/src/summarization/map-reduce.ts`.

**Verified finding:** five consecutive full-document summaries of `employee-handbook.txt` returned grounded, cited answers. Early failures were traced to truncated evidence, invalid citation markers, and paraphrasing an injected instruction. Full-text hydration, explicit valid-ID lists, and omission of instruction-like notes from summaries fixed all three.

## 13. Multi-document analysis

**What:** retrieve separately from each target document, then ask for a conflict-aware synthesis with separate citations.

**Why:** a single top-K query can under-represent one document, and contradictions must be reported rather than averaged away.

**Where:** `ai/src/analysis/multi-document.ts`.

**Verified finding:** comparison of `employee-handbook.txt` and `leave-policy.txt` identified both the 15-vs-20 vacation-day conflict and the conflicting carry-over rules, cited both sources, and set `conflictDetected: true`.

## 14. Streaming with NDJSON over Fetch

**What:** the server writes one JSON object per line; the browser reads `response.body.getReader()`, decodes chunks, splits on newlines, and updates the DOM progressively.

**Why:** users see answers as they are generated, and one event format carries metadata, text deltas, sources, completion, and errors.

**Where:** `ai/src/routes/chat.ts`, `backend/src/routes/chat.ts`, `frontend/public/app.js`.

**Verified finding:** ordered `start`, `status`, `token`, `sources`, and `complete` events were observed through both services. Invalid upstream lines become explicit `error` events.

## 15. Streaming cancellation lifecycle

**What:** `req.on('close')` signals that the request body has finished; `res.on('close')` signals response completion or client disconnect.

**Why:** using the wrong lifecycle event aborted streams immediately after the POST body was read.

**Where:** both chat routes.

**Verified finding:** after switching to `res.on('close')`, real streams completed normally. Stop/new-chat controls in the frontend call `AbortController.abort()`.

## 16. Request IDs, timeouts, and structured logs

**What:** each request gets an ID that travels through both services and into JSON log lines. Outbound calls have timeouts.

**Why:** hung Ollama calls or failed ingestion are otherwise hard to diagnose. Errors return a stable machine-readable code plus request ID.

**Where:** `backend/src/middleware/`, `ai/src/middleware/`, `backend/src/clients/ai-engine.ts`.

**Verified finding:** smoke-test logs showed matching request paths/statuses and structured JSON lines. Health checks use short timeouts and do not claim unhealthy services are online.

## 17. Structured outputs from local models

**What:** ask the model for JSON matching a schema, validate with Zod, and retry with a schema reminder on malformed output.

**Why:** free-form classifier text is unreliable for controlling execution.

**Where:** `ai/src/llm/ollama-client.ts`, `ai/src/intent/registry.ts`, `ai/src/evidence/sufficiency.ts`, `ai/src/response/grounding.ts`.

**Verified finding:** `qwen3.5:4b` needs `"think": false` for compact structured JSON. This is set for every Ollama call.

## 18. Tests passing is not typechecking passing

**What:** Vitest transpiles TypeScript without type-checking the whole tree.

**Why:** a test suite can be green while `tsc` finds errors in unexercised code.

**Where:** root `npm test`, `npm run typecheck`, `npm run build`.

**Verified finding:** final verification requires all three. The last full run passed 60 mocked unit tests (13 backend, 47 AI Engine) and clean typecheck/build.

## 19. Eventual consistency in a vector database

**What:** a successful upsert is not always immediately visible to a query or fetch.

**Why:** distributed indexes converge asynchronously; a single read can produce a false failure.

**Where:** `ai/src/ingestion/pipeline.ts`, `ai/src/vector/pinecone-client.ts`.

**Verified finding:** post-upsert verification retries 10 times at 300 ms. Deleting from an empty namespace returns a Pinecone 404 `"Namespace not found"` that is intentionally treated as a successful no-op.

## 20. Honest claims about grounding

**What:** validation can be measured with adversarial and no-answer cases, but cannot guarantee zero hallucinations.

**Why:** the project requirement forbids claiming perfect prevention. A small local model can still produce false abstentions or, rarely, unsupported phrasing.

**Where:** documented limitations in `README.md` and `docs/IMPLEMENTATION_PLAN.md`.

**Verified finding:** automated tests are mocked and do not require Ollama or Pinecone. All live results are reported separately as explicitly executed checks.
