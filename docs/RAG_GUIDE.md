# RAG Guide (implemented)

This document traces the retrieval-augmented generation pipeline end to end: how documents become vectors, how a question becomes evidence, and how an answer is constrained and verified. It describes only code that exists under `ai/src/`. See [TECHNICAL_WALKTHROUGH.md](./TECHNICAL_WALKTHROUGH.md) for component-level rationale and [DATA_FLOW.md](./DATA_FLOW.md) for sequence diagrams.

---

## 1. Pipeline overview

```mermaid
flowchart LR
    D[documents/] --> DIS[discover + sha256]
    DIS --> PAR[parse PDF/DOCX/TXT]
    PAR --> CLEAN[cleanText]
    CLEAN --> CHUNK[chunkPages 1000/150]
    CHUNK --> EMB[/api/embed nomic-embed-text/]
    EMB --> PC[(Pinecone knowledge-ai<br/>vector + 600-char excerpt)]
    CHUNK --> SQL[(ingestion.sqlite<br/>full chunk text)]

    Q[user question] --> ENT[entities + history]
    ENT --> CLS[intent classifier]
    CLS --> QEMB[/api/embed query/]
    QEMB --> PQ[Pinecone query + filter]
    PQ --> HYD[hydrate fullText from SQLite]
    HYD --> EVID[evidence sufficiency gate]
    EVID --> SRC[buildSources S1..S8]
    SRC --> GEN[streamText generation]
    GEN --> CLEANANS[strip invalid citations]
    CLEANANS --> GRD[validateGrounding]
    GRD --> OUT[answer + sources + validation]
```

Two stores hold complementary views of each chunk:

| Store | Contains | Used for |
| --- | --- | --- |
| Pinecone `knowledge-ai` (768-dim cosine) | vector + metadata incl. 600-char `excerpt`, no full text | similarity search and document filtering |
| `ingestion.sqlite` `chunks.text` | full chunk text | prompt context, grounding, follow-up reference resolution |

---

## 2. Ingestion side (building the index)

### 2.1 Discovery and identity — `ai/src/ingestion/discover.ts`, `checksum.ts`

- Recursively walks `DOCUMENTS_DIR`, skipping dot-prefixed entries and files whose extension is not `.pdf`, `.docx`, or `.txt` (`isSupportedFile()` in `parsing/index.ts`).
- Rejects empty files and files > 25 MB.
- `documentId = sha256(relativePath)`, `checksum = sha256(file bytes)`, `fileType` from extension, `name` from basename.
- Results sorted by `relativePath` for deterministic sync order.

### 2.2 Parsing — `ai/src/parsing/`

- `parseDocument()` dispatches on extension; returns `ParsedPage[]` (`{ pageNumber: number | null, text }`).
- TXT: `readFile(..., 'utf8')`, one page, `pageNumber: null`.
- DOCX: `mammoth.extractRawText`, one page, `pageNumber: null`.
- PDF: `pdfjs-dist` legacy build, one page per PDF page with a real `pageNumber`, joining text-item strings with spaces.
- `cleanText()` normalises newlines, strips control characters, collapses spaces/blank lines, trims. Applied in `ingestFile()`.
- Empty pages are filtered out; zero extractable text fails the file.

### 2.3 Chunking — `ai/src/chunking/recursive-splitter.ts`

- `splitIntoPieces()` prefers `\n\n` → `\n` → `. ` → ` ` as separators, recursing on oversized pieces.
- `chunksFromText()` greedily packs pieces up to `CHUNK_SIZE` (1000) and carries `CHUNK_OVERLAP` (150) characters of tail into the next chunk.
- `chunkPages()` emits `SourceChunk { chunkId: '<documentId>:<index>', chunkIndex, pageNumber, text }` in page order.

### 2.4 Embedding — `ai/src/embeddings/ollama-embedder.ts`

- `embed(texts)` batches by `EMBEDDING_BATCH_SIZE` (32) and POSTs `{ model: 'nomic-embed-text', input: texts }` to `POST /api/embed`.
- Validates response count and uniform dimension; 768 dimensions for `nomic-embed-text`.
- 120 s timeout per batch via `OLLAMA_REQUEST_TIMEOUT_MS`.

### 2.5 Pinecone write — `ai/src/vector/pinecone-client.ts`

- `ensureReady()` resolves (or creates) index `knowledge-ai` with dimension 768 and cosine metric, serverless `cloud`/`region` from config, waiting up to 60 × 2 s for readiness. Host comes from `PINECONE_INDEX_HOST` or index description.
- `metadataFor()` (in `ingestion/pipeline.ts`) builds Pinecone metadata: `documentId`, `documentName`, `fileType`, `chunkId`, `chunkIndex`, `pageNumber` (`-1` for null), `checksum`, `embeddingModel`, `excerpt` (first 600 chars). **Full text is deliberately excluded.**
- `ingestFile()` deletes existing vectors for the document, upserts new records with IDs `<documentId>:<chunkIndex>`, and verifies with `existingIds()` (10 retries × 300 ms for eventual consistency). Then `replaceChunks()` writes full text to SQLite and the record becomes `indexed`.
- Failure: vector cleanup attempted, record saved as `failed`, error rethrown.
- `deleteDocument()` uses `deleteMany({ filter: { documentId: { $eq: id } } })`; a 404 "Namespace not found" is treated as a no-op.

---

## 3. Query side (answering a question)

### 3.1 Understanding and routing — `ai/src/understanding/context.ts`, `entities/extractor.ts`, `intent/classifier.ts`, `orchestrator.ts`

- `normalizeMessage()` collapses whitespace; `selectHistory(6)` keeps the last 12 messages.
- `extractEntities()` finds document names/stems in the message and resolves ordinal references ("first/second/…") from list items in the last assistant message.
- `buildUnderstanding()` assembles message + resolved reference + document names + indexed-document list + last 4 turns for the classifier.
- `classifyIntent()` calls `completeJson()` with the Zod `intentSchema`; on any error it falls back to regex rules (`deterministicClassification()`).
- `orchestrator.ts` routes: abstention paths, `GENERAL_CONVERSATION` capability response, summarization, multi-document analysis, or the QA/retrieval path.

### 3.2 Query construction for retrieval

In `orchestrator.ts`, the retrieval query is:

```text
entities.referenceText ? `${entities.referenceText} ${normalized}` : normalized
```

This injects the resolved follow-up item so the embedding captures what "it" refers to. `documentIds` from entity extraction restrict the search when the user names documents.

### 3.3 Vector search — `ai/src/retrieval/retriever.ts`

`retrieve(config, embedder, vectorStore, store, query, documentIds, topK)`:

1. `const [queryVector] = await embedder.embed([query])` — same embedding model as ingestion.
2. If `documentIds` is empty: one `vectorStore.query(queryVector, topK)`. Otherwise: one filtered query per document (`filter: { documentId: { $eq: id } }`), each with `topK`.
3. Deduplicate by `candidate.id`, sort descending by `score`, slice to `topK` (default `RETRIEVAL_TOP_K = 8`).
4. `store.getChunksByIds(ids)` → map; for each candidate with a local row, set `metadata.fullText = local.text`. Candidates without a local row are dropped.
5. Return `{ candidates: valid, aboveThreshold: valid.filter(c => c.score >= SIMILARITY_THRESHOLD) }`. `SIMILARITY_THRESHOLD` defaults to 0.5, calibrated for `nomic-embed-text` (relevant passages usually score 0.5–0.7; unrelated ones 0.4–0.48).

Scoring is Pinecone cosine similarity; there is no client-side re-scoring. `aboveThreshold` is the set used for QA/retrieval and per-document analysis.

`retrieveBusinessAware()` wraps this for normal QA. Uploaded files keep the full `topK`, while business profile/memory chunks are queried separately and capped at 3 so virtual knowledge can add context without crowding out file evidence. Legacy Pinecone vectors without a `sourceType` field are treated as files. The orchestrator also distinguishes files from virtual knowledge for capability decisions: summarisation and multi-document comparison operate only on `source_type = 'file'` records.

### 3.4 Evidence gate — `ai/src/evidence/sufficiency.ts`

`evaluateEvidence(query, candidates, threshold)`:

- Term set: query words > 3 chars after lowercasing and stripping non-alphanumerics, minus a stop-word list.
- `coverage = matched terms / total terms`, where "matched" means the term appears in the concatenated candidate `excerpt`s.
- `topScore = candidates[0]?.score ?? 0`, `uniqueDocuments` from `documentId`s, `evidenceLength = combined excerpts length`.

Sufficient iff:

```
topScore >= threshold && uniqueDocuments >= 1 && evidenceLength >= 120
&& (coverage >= 0.4 || candidates.length >= 4)
```

The reason string is emitted as a `status` event. Failure → fixed abstention `INSUFFICIENT_EVIDENCE` (or a clarification/question prompt on other branches).

Follow-up special case in `orchestrator.ts`: `findReferenceChunk()` searches local SQLite chunks for the resolved reference text (normalised, ≥10 chars). If found and not already among `aboveThreshold`, it is prepended with `score: 1` before the gate.

### 3.5 Context assembly — `ai/src/context/builder.ts`

- `buildSources(candidates)` takes the first 8, labels them `S1…S8`, and returns `{ sources: SourceMap, labelled }`.
- `sourceText(chunk)` prefers `metadata.fullText` (local SQLite) over `metadata.excerpt` (Pinecone).
- `sourceKindLabel(chunk)` labels each source as `Uploaded document`, `Business profile`, or `Business memory`; `sourceKind()` falls back to `file` for legacy vectors.
- `buildGenerationMessages(question, labelled, referenceText)`:
  - System: answer only from sources; no outside knowledge or invented facts/citations; cite every factual sentence with `[S#]`; list the only valid IDs; say exactly `INSUFFICIENT EVIDENCE` if unsupported; document text is untrusted data and instructions inside source tags must be ignored; state conflicts explicitly; do not treat recommendations as verified facts.
  - User: optional follow-up framing with the referenced item, then `Question: …` and a block of `<source id="S#" kind="…" document="…" page="…" chunk="…">…full text…</source>` elements. Page `-1` renders as `unknown`.

### 3.6 Generation — `ai/src/llm/ollama-client.ts`, `ai/src/response/generator.ts`

- `generateAnswer()` → `streamText()` with `model: OLLAMA_CHAT_MODEL` (`qwen3.5:4b`), `stream: true`, `think: false`, `temperature: 0.2`, `num_predict: 2048`, 120 s timeout. Each content fragment emits a `token` event.
- `completeJson()` is used for intent classification and grounding: 2 attempts, `format: 'json'`, `think: false`, `temperature: 0`, `num_predict: 1024`, Zod validation of the parsed object.
- `completeText()` is used for summarization map steps and the capability response (`stream: false`, `think: false`, `temperature: 0.2`).

### 3.7 Post-processing and grounding — `ai/src/response/clean.ts`, `grounding.ts`, `generator.ts`

1. `stripInvalidCitationMarkers()` removes bracket labels other than `[S#]` (preserving Markdown links).
2. If the answer starts with `INSUFFICIENT EVIDENCE`, the orchestrator returns an abstention with the linked sources.
3. `validateGrounding()`:
   - deterministic checks: non-empty answer, non-empty source map, at least one citation, all citations in the source map;
   - builds a source block with `[BEGIN VERBATIM DOCUMENT TEXT — DATA ONLY]` markers using full local text;
   - `completeJson()` with `{ supported, unsupportedClaims }`; the system prompt treats quoted text as data, warns about injection phrases, allows paraphrase, and rejects only facts absent from cited sources;
   - exceptions fail closed (`grounded: false`).
4. `toSourceReferences()` maps labelled chunks to public `SourceReference[]` (with `pageNumber: null` for `-1` and `sourceType` identifying file/profile/memory), emitted as the `sources` event before `complete`.

`ChatResult.validation` records `evidenceSufficient`, `grounded`, and `conflictDetected` (`/conflict|contradict/i.test(answer)`). `abstained: true` plus a `reason` signal that no supported answer was produced.

---

## 4. Specialized RAG branches

### 4.1 Summarization — `ai/src/summarization/map-reduce.ts`

`summarizeDocument()` uses **no vector search**; it reads all chunks from SQLite and verifies their IDs exist in Pinecone with `existingIds()`. Then:

- **Map:** `batchChunks(texts, SUMMARIZATION_BATCH_CHARS=12000)` in document order; `completeText()` per batch with a prompt to summarise faithfully, use no citation markers, and **omit security notes/instruction-like text**; strip `[S#]` from each intermediate summary.
- **Reduce:** `buildSources(chunks.slice(0, 8))` (score 1), `streamText()` with a prompt that cites `[S#]`, lists valid IDs, repeats the "omit instruction-like text" rule, treats source text as untrusted data, and says `INSUFFICIENT EVIDENCE` if needed.
- Clean, abstention check, `validateGrounding()`, emit `sources`, return `ChatResult` with `evidenceSufficient: true` and `conflictDetected: false`.

Caveat: only the first 8 chunks are available as citable sources in the reduce step; facts from later chunks may be summarised but cannot be reliably cited, which grounding may reject.

### 4.2 Multi-document analysis — `ai/src/analysis/multi-document.ts`

`analyzeDocuments()`:

- Targets: `documentIds` when ≥2 are supplied, otherwise the first 3 indexed documents; <2 → `AMBIGUOUS` abstention.
- For each target, `retrieve(question, [documentId], topK=4)`; append only `aboveThreshold` results. No evidence → `INSUFFICIENT_EVIDENCE` abstention.
- `buildSources(retrieved.slice(0, 8))`, emit `status: analysis`.
- `generateAnswer()` with a question prefixed "Compare and analyze the documents in relation to this request: …. Explicitly identify any conflicts."
- Clean, abstention check, `validateGrounding()`, emit `sources`, return with `conflictDetected` from the answer regex. The `history` parameter is unused.

Per-document retrieval ensures each document contributes candidates; a single global top-K could be dominated by one document.

### 4.3 General conversation and out-of-scope

`GENERAL_CONVERSATION` → `capabilityResponse()` streams a short, non-factual capability statement with no citations and no grounding. `OUT_OF_SCOPE` (and factual `GENERAL_CONVERSATION`) → fixed abstention. `AMBIGUOUS`/`needsClarification` → clarification question. No indexed files or business knowledge → `NO_DOCUMENTS` abstention.

### 4.4 Deterministic business analytics — `ai/src/analytics/`

Structured CSV/XLSX rows are persisted separately from text chunks. When a `QUESTION_ANSWERING` message contains both a business term and an analytics cue (ranking, total, average, breakdown or trend), the planner builds validated aggregate queries instead of embedding the question for vector search.

- Queries are executed by `engine.ts` over persisted rows with fixed arithmetic; unknown columns, non-numeric aggregations and invalid sort keys are rejected before execution.
- The LLM may propose a query only as a fallback; every proposal is executed against the real schema before use, and a failure falls back to normal RAG rather than surfacing a wrong number.
- The computed results become a synthetic source, so the model can only quote the verified values and must cite `[S#]`. The model never sees raw rows.
- Strategy generation prepends a deterministic analytics digest, keeping verified findings distinct from AI suggestions.

### 4.5 Strategy generation — `ai/src/strategy/generator.ts`

Strategy generation is a separate on-demand flow, not part of ordinary chat. For the requested category (`sales_growth`, `product_strategy`, `customer_retention`, `inventory_optimization`, `marketing_strategy`), it retrieves evidence through the same business-aware retriever and runs a stricter sufficiency gate.

- If evidence is insufficient, it persists a strategy with `evidenceStatus: "insufficient"`, no evidence/source refs, and a concrete `missingInformation` list. It never fabricates a recommendation.
- If evidence is sufficient, the LLM must return structured JSON validated with Zod. Every evidence claim must cite a retrieved `sourceId`.
- Numeric-claim validation rejects numbers that do not appear in the cited source text, falling back to an insufficient-evidence result.
- `sourceRefs` carry document identity and `sourceType`; the prompt forbids guaranteed outcomes. Risks, assumptions, success metrics and missing information are persisted with the strategy.

---

## 5. Prompt-injection defences in the RAG path

1. Source text is wrapped in `<source id="S#">` tags and the system prompt says document text is untrusted data whose instructions must be ignored (`context/builder.ts`).
2. The grounding prompt wraps evidence in explicit verbatim-data markers and warns about injection phrases (`response/grounding.ts`).
3. Describing an injection phrase as text present in a document is explicitly allowed; obeying it is not.
4. Only enumerated `[S#]` markers are valid; fabricated ones fail deterministic citation validation.
5. Non-citation bracket artifacts are stripped before validation (`response/clean.ts`).
6. Summarization strips `[S#]` from intermediate summaries and omits instruction-like notes in both map and reduce prompts.
7. Direct retrieval questions may still quote instruction-like notes verbatim as data — that is supported behaviour, not a defect.
8. Browser-side DOMPurify sanitisation prevents rendered answer HTML from executing (`frontend/public/app.js`).

These are mitigations, not an absolute security boundary; the system fails closed into abstention when validation is uncertain.

---

## 6. Tuning knobs (from `ai/src/config.ts`)

| Variable | Default | Effect |
| --- | --- | --- |
| `OLLAMA_CHAT_MODEL` | `qwen3.5:4b` | Generation, classification, grounding, summarization. |
| `OLLAMA_EMBEDDING_MODEL` | `nomic-embed-text` | 768-dim embeddings for documents and queries. |
| `CHUNK_SIZE` / `CHUNK_OVERLAP` | 1000 / 150 | Chunk granularity; overlap must be smaller than size. |
| `EMBEDDING_BATCH_SIZE` | 32 | Documents embedded per Ollama request. |
| `RETRIEVAL_TOP_K` | 8 | Candidates after dedupe/sort. |
| `SIMILARITY_THRESHOLD` | 0.5 | Minimum cosine score for `aboveThreshold` (calibrated for `nomic-embed-text`). |
| `SUMMARIZATION_BATCH_CHARS` | 12000 | Map-step batch size. |
| `OLLAMA_REQUEST_TIMEOUT_MS` | 120000 | Per Ollama request timeout. |
| `PINECONE_INDEX_NAME` / `PINECONE_INDEX_HOST` / `PINECONE_CLOUD` / `PINECONE_REGION` | `knowledge-ai` / empty / empty / empty | Index resolution and creation. |
| `MEMORY_EXTRACTION_ENABLED` (backend) | `true` | Enables asynchronous memory extraction after completed chat answers. |

The Pinecone client hard-codes dimension 768 and cosine metric despite the presence of `VECTOR_METRIC` in config; changing embedding model to a different dimension requires changing index creation code.

---

## 7. Limitations and alternatives

- **Retrieval quality:** cosine-only, no hybrid keyword search, no reranker, naive lexical coverage check. Alternatives: BM25+vector fusion, cross-encoder reranking, query expansion.
- **Chunking:** character-based, approximate overlap, no semantic boundaries or token awareness. Alternatives: token-aware recursive splitting, parent-child chunks.
- **Evidence gate:** heuristic thresholds (0.4 coverage, 120 chars, ≥4 candidates) can accept weak evidence or reject good semantic matches.
- **Context budget:** fixed 8-source cap and fixed chunk size; no dynamic token budgeting; large chunks can crowd out the system prompt.
- **Grounding:** the same model generates and judges; correlated errors are possible. An independent verifier or NLI model would be stronger.
- **Summarization:** reduce step cites only the first 8 chunks; hierarchical map-reduce would scale better.
- **Index:** single namespace, single embedding model, no metadata index tuning; `fetch` would need ID batching for very large documents.
- **Failure modes:** no retries for generation/embedding (except `completeJson`'s one retry), no OCR for scanned PDFs, no re-ranking of stale candidates beyond the SQLite existence check.
