# Data Flow (implemented)

This document traces every significant request and data path through the running application. It complements [TECHNICAL_WALKTHROUGH.md](./TECHNICAL_WALKTHROUGH.md) (internals and rationale) and [DATABASE_GUIDE.md](./DATABASE_GUIDE.md) / [RAG_GUIDE.md](./RAG_GUIDE.md) (focused references).

All paths are relative to `knowledge-ai/`.

---

## 1. System-level map

```mermaid
flowchart LR
    U[Browser] -->|"POST /api/chat, /api/documents, /health"| F["Frontend server.mjs :5500<br/>static + proxy"]
    F -->|"proxied /api/* and /health"| B["Backend :4000<br/>Express API"]
    B -->|"internal HTTP<br/>Bearer + X-Request-ID"| A["AI Engine :5000<br/>Express + orchestrator"]
    A -->|"/api/chat, /api/embed"| O[("Ollama :11434<br/>qwen3.5:4b / nomic-embed-text")]
    A -->|"SDK: upsert / query / fetch / delete"| P[("Pinecone<br/>index knowledge-ai")]
    A -->|"ingestion.sqlite"| SI[("SQLite")]
    B -->|"conversations.sqlite"| SB[("SQLite")]
    D[("documents/<br/>PDF / DOCX / TXT")] --> A
```

The browser never contacts the backend directly on port 4000 in normal use — `frontend/server.mjs` proxies same-origin `/api/*` and `/health`. The backend is the only caller of the AI Engine; the AI Engine is the only caller of Ollama and Pinecone.

---

## 2. Chat request lifecycle (the main flow)

### 2.1 Sequence

```mermaid
sequenceDiagram
    participant JS as app.js
    participant FE as server.mjs :5500
    participant BE as backend chat.ts :4000
    participant DB as conversations.sqlite
    participant CL as ai-engine.ts client
    participant AE as ai chat.ts :5000
    participant OR as orchestrator.ts
    participant OL as Ollama
    participant PC as Pinecone
    participant IS as ingestion.sqlite

    JS->>FE: POST /api/chat {message, conversationId?}
    FE->>BE: proxyApi: forward method + body + content-type
    BE->>BE: zod validate message/history/conversationId
    BE->>DB: ensureSession(id); getMessages; appendMessage(user)
    BE->>CL: streamChat(message, history, requestId, signal)
    CL->>AE: POST /ai/chat (Bearer token, X-Request-ID)
    AE->>AE: zod validate; open NDJSON response
    AE->>OR: run({message, history, requestId, emit, signal})
    OR->>OL: completeJson(intent)
    OR-->>AE: emit start, status(intent)
    OR->>PC: query(queryVector[, documentId filter])
    OR->>IS: getChunksByIds → hydrate fullText
    OR->>OR: evaluateEvidence → buildSources S1..S8
    OR-->>AE: emit status(evidence)
    OR->>OL: streamText(generation) → emit token per chunk
    OR->>OL: completeJson(grounding)
    OR-->>AE: emit sources
    OR-->>AE: return ChatResult
    AE-->>BE: emit complete
    BE->>DB: appendMessage(assistant, answer, sources)
    BE-->>FE: NDJSON forwarded line-by-line
    FE-->>JS: NDJSON forwarded line-by-line
    JS->>JS: handleEvent → markdown + citation chips
```

### 2.2 Step-by-step with exact functions

1. **Frontend send** — `frontend/public/app.js` `sendMessage(text)` POSTs to `${API_BASE}/chat` (`API_BASE = '/api'`) with `{ message, conversationId? }` and an `AbortController` signal. It stores the returned `X-Conversation-ID` in `sessionStorage`.
2. **Frontend proxy** — `frontend/server.mjs` `proxyApi()` forwards the request to `BACKEND_URL + req.url`, streams the response body, and copies a whitelist of headers. On failure it writes `502 PROXY_ERROR`.
3. **Backend validation and session** — `backend/src/routes/chat.ts` uses `chatSchema` (Zod), then `ConversationStore.ensureSession`, `getMessages`, `appendMessage(..., 'user', ...)`.
4. **Backend streaming setup** — sets `Content-Type: application/x-ndjson`, `Cache-Control: no-cache, no-transform`, `X-Conversation-ID`, `X-Accel-Buffering: no`. Creates an `AbortController` with `AI_REQUEST_TIMEOUT_MS` and `res.on('close', onClose)`.
5. **Internal call** — `backend/src/clients/ai-engine.ts` `streamChat()` posts to `/ai/chat` with `Authorization: Bearer <AI_ENGINE_TOKEN>` and `X-Request-ID`.
6. **AI route** — `ai/src/routes/chat.ts` validates, sets NDJSON headers, defines `emit()`, and calls `runtime.orchestrator.run(...)` with the external abort signal.
7. **Orchestrator** — `ai/src/orchestrator.ts` `run()` emits `start`, then normalises (`understanding/context.ts`), selects history, extracts entities (`entities/extractor.ts`), builds understanding, and classifies intent (`intent/classifier.ts` → `completeJson`). Emits `status: intent`.
8. **Routing** — based on `Classification`, it either abstains, returns a capability statement, asks for clarification, summarizes (`summarization/map-reduce.ts`), analyses (`analysis/multi-document.ts`), or follows the QA/retrieval path below.
9. **Retrieval** — `retrieval/retriever.ts` embeds the query, queries Pinecone (optionally filtered per document), dedupes/sorts/slices, hydrates full text from `ingestion.sqlite`, and splits into `candidates` / `aboveThreshold`.
10. **Evidence gate** — `evidence/sufficiency.ts` `evaluateEvidence()` decides sufficiency; emits `status: evidence`.
11. **Context + generation** — `context/builder.ts` `buildSources()` labels S1…S8 and `buildGenerationMessages()` creates the prompt; `response/generator.ts` `generateAnswer()` calls `llm/ollama-client.ts` `streamText()`, which emits `token` events as Ollama streams.
12. **Validation** — `response/clean.ts` `stripInvalidCitationMarkers()`, then `response/grounding.ts` `validateGrounding()` (`completeJson`). Emits `sources`.
13. **Completion** — the AI route emits `complete` with the `ChatResult`.
14. **Backend forwarding** — `processLine()` parses each NDJSON line, forwards valid events verbatim, captures `complete.data`, flags `error` events, and appends the assistant message with sources to `conversations.sqlite`.
15. **Frontend rendering** — `consumeStream()` → `handleEvent()` → `renderMarkdown()` (marked + DOMPurify) and `renderSources()`; `[S#]` becomes a clickable chip that opens the matching `<details>` source.

### 2.3 Data shapes crossing each boundary

| Boundary | Shape |
| --- | --- |
| Browser → frontend proxy → backend | `{ message: string, conversationId?: string, history?: HistoryMessage[] }` |
| Backend → AI Engine | `{ message, history, requestId }` + header `Authorization: Bearer …` |
| AI Engine → browser (via proxies) | NDJSON lines of `ChatEvent` (`start`, `status`, `token`, `sources`, `complete`, `error`) |
| Backend → SQLite | `sessions` row + `messages` rows with `sources_json` |
| Browser storage | Only `knowledge-ai.conversationId` in `sessionStorage` |

---

## 3. NDJSON stream framing and buffering

All three consumers use identical line-buffering logic:

```text
buffer += decoder.decode(value, { stream: true })
lines = buffer.split('\n')
buffer = lines.pop()          // last element may be a partial line
for (line of lines) processLine(line)
// after EOF: processLine(buffer)
```

- `ai/src/routes/chat.ts` `emit()` writes one event per line.
- `backend/src/routes/chat.ts` `processLine()` forwards each valid line and converts parse failures into an `INVALID_NDJSON` error event.
- `frontend/public/app.js` `consumeStream()`/`processLine()` dispatches events; invalid events only update the meta line, they do not break the stream.
- `ai/src/llm/ollama-client.ts` `streamText()` uses the same buffering on Ollama's streaming response and emits one `token` event per content fragment.

Headers that keep the stream unbuffered: `application/x-ndjson`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`.

Client disconnect: every streaming route uses `res.on('close', onClose)` to abort its upstream `fetch`. `req.on('close')` is deliberately avoided — it fires after the request body is consumed and would abort healthy streams.

---

## 4. Conversation history flow

```mermaid
sequenceDiagram
    participant JS as app.js
    participant BE as backend chat.ts
    participant DB as ConversationStore
    participant AE as AI Engine
    participant OR as orchestrator

    Note over JS: sessionStorage holds conversationId only
    JS->>BE: POST /api/chat {message, conversationId?}
    BE->>DB: ensureSession(conversationId ?? UUID)
    BE->>DB: getMessages(session.id)
    BE->>DB: appendMessage(session.id, 'user', message)
    BE->>AE: {message, history: suppliedHistory ?? storedHistory}
    OR->>OR: selectHistory(history, 6 turns) → last 12 messages
    OR->>OR: extractEntities(history) → ordinal references
    OR->>OR: buildUnderstanding → last 4 turns to classifier
    BE->>DB: appendMessage(session.id, 'assistant', answer, sources)
```

Important behaviour: if the caller supplies `history`, it **replaces** the stored history (`parsed.data.history ?? history` in `backend/src/routes/chat.ts`). The current frontend never sends `history`, so stored messages are used. History is persisted only in `storage/conversations.sqlite`; it is not sent back to the browser by the chat endpoint (the UI renders from the stream). Conversation CRUD lives in `backend/src/routes/conversations.ts`.

---

## 5. Ingestion data flow

```mermaid
sequenceDiagram
    participant C as Caller (curl/API)
    participant B as Backend documents.ts
    participant A as AI Engine documents.ts
    participant PIPE as ingestion/pipeline.ts
    participant DIS as ingestion/discover.ts
    participant PAR as parsing/*
    participant CH as chunking/recursive-splitter.ts
    participant E as embeddings/ollama-embedder.ts
    participant V as vector/pinecone-client.ts
    participant DB as storage/database.ts

    C->>B: POST /api/documents/sync {documentIds?}
    B->>A: POST /ai/documents/sync (Bearer)
    A->>V: ensureReady() → resolve/create index
    A->>DIS: discoverDocuments(DOCUMENTS_DIR)
    DIS->>DIS: skip dotfiles/unsupported; reject empty or >25MB
    DIS->>DIS: id = sha256(relativePath); checksum = sha256(file)
    A->>DB: listDocuments() → compare checksums
    loop each changed file
        A->>DB: saveDocument(status='processing')
        A->>PAR: parseDocument(path, ext) → ParsedPage[]
        A->>PAR: cleanText(page.text)
        A->>CH: chunkPages(pages, size, overlap, documentId)
        A->>E: embed(chunkTexts) (batches of 32)
        A->>V: deleteDocument(file.id); upsert(vectors + metadata)
        A->>V: existingIds(ids) (retry 10×300ms)
        A->>DB: replaceChunks(ChunkRecord[])
        A->>DB: saveDocument(status='indexed')
    end
    opt full sync
        A->>V: deleteDocument(removed.id)
        A->>DB: deleteChunks + saveDocument(status='deleted')
    end
    A-->>B: IngestionSummary
    B-->>C: { data: summary }
```

Key derivations:

- `documentId = sha256(relativePath)` — stable across renames of the directory root.
- `chunkId = <documentId>:<chunkIndex>` — stable per document/chunk position.
- Pinecone metadata: `documentId`, `documentName`, `fileType`, `chunkId`, `chunkIndex`, `pageNumber` (`-1` if null), `checksum`, `embeddingModel`, `excerpt` (first 600 chars). **No full text.**
- SQLite `chunks.text`: the full chunk text, used later for generation and grounding.

Failure path in `ingestFile()`: attempt `vectorStore.deleteDocument()`, save the record as `failed` with the error message, rethrow; the caller increments `summary.failed` and continues with the next file.

---

## 6. Deletion and re-sync flow

Two ways a document leaves the index:

1. **Explicit delete** — `DELETE /api/documents/:id` → `ai/src/routes/documents.ts` → `deleteDocument()` in `ingestion/pipeline.ts`: `vectorStore.deleteDocument()` → `store.deleteChunks()` → `saveDocument({ status: 'deleted', chunkCount: 0 })`. This is a soft delete at the record level.
2. **Disappeared on disk** — during a full `syncDocuments()`: every existing record whose ID is not in the newly discovered set (and is not already `deleted`) goes through the same vector-delete + chunk-delete + status=`deleted` sequence.

Re-add flow: a file that comes back with the same path and checksum still has a `deleted` record, so `unchanged` is false (it requires `status === 'indexed'`), and `ingestFile()` re-processes it, reusing the original `discoveredAt`. The unconditional delete-then-upsert in `ingestFile()` also recovers from a partially completed prior run.

Pinecone 404 "Namespace not found" on delete is swallowed as a no-op by `vector/pinecone-client.ts`.

---

## 7. Special-purpose chat branches

```mermaid
flowchart TD
    A[classifyIntent] --> B{intent}
    B -->|OUT_OF_SCOPE / factual GENERAL| C[abstain OUT_OF_SCOPE]
    B -->|GENERAL_CONVERSATION| D[capabilityResponse streamed, no citations]
    B -->|AMBIGUOUS / needsClarification| E[ask clarification, abstain]
    B -->|no indexed docs| F[abstain NO_DOCUMENTS]
    B -->|SUMMARIZATION| G[summarizeDocument]
    B -->|MULTI_DOC_ANALYSIS| H[analyzeDocuments]
    B -->|QA / RETRIEVAL| I[retrieve → evidence → generate → ground]
    G --> J[status(summaries) → token → sources → complete]
    H --> K[per-doc retrieve → conflict-aware generate → ground]
    I --> L[status(intent/evidence) → token → sources → complete]
```

- **Summarization** (`summarization/map-reduce.ts`): full-text chunks from SQLite → ordered batches (~12 000 chars) → `completeText` per batch (map) → `[S#]` stripped from intermediates → `streamText` reduce with first-8-chunk sources → grounding → `sources` + complete.
- **Multi-document** (`analysis/multi-document.ts`): ≥2 targets (explicit IDs, else first 3 indexed) → `retrieve(..., topK=4)` per document → union capped at 8 sources → generate with "Explicitly identify any conflicts" → grounding.
- **Follow-ups** (`entities/extractor.ts` + `orchestrator.ts` `findReferenceChunk`): ordinal word ("the second one") resolves a markdown list item from the last assistant message; a local chunk containing that text is prepended to the candidate set with `score: 1`, and the generation question is rewritten to "Explain this previously discussed item using only the sources: …".

---

## 8. Health, status and document listing flows

- `GET /health` on the backend calls `checkAiEngine()` (2 s timeout) and reports `aiEngine: ok|unavailable`. `frontend/public/app.js` `refreshStatus()` polls this plus `/api/documents` every 30 s and displays "Services online", "Backend offline" or "AI Engine offline".
- `GET /health` on the AI Engine calls `checkOllama()` (`/api/tags`, 2 s) and reports `ollama`, `pinecone: not_configured|not_checked`, model names, and `indexedDocuments` (count of `status === 'indexed'` records). `embeddingDimension` is intentionally `null`.
- `GET /api/documents` → backend `requestAiJson('/ai/documents')` → `runtime.store.listDocuments()`. The frontend counts only `status === 'indexed'`.

---

## 9. Data ownership summary

| Data | Written by | Read by | System of record |
| --- | --- | --- | --- |
| Document lifecycle, checksums, statuses, chunk counts, errors | `ingestion/pipeline.ts` | document routes, health, orchestrator | `storage/ingestion.sqlite` |
| Full chunk text | `ingestion/pipeline.ts` (`replaceChunks`) | `retriever.ts`, `summarization`, `orchestrator.findReferenceChunk` | `storage/ingestion.sqlite` |
| Vectors + 600-char excerpts | `ingestion/pipeline.ts` via `vector/pinecone-client.ts` | `retriever.ts`, `summarization.existingIds` | Pinecone `knowledge-ai` |
| Sessions and messages (+ sources JSON) | `backend/src/routes/chat.ts`, `conversations.ts` | chat route (history), conversation routes | `storage/conversations.sqlite` |
| Conversation ID | frontend `app.js` | backend `ensureSession` | browser `sessionStorage` |
| Config/secrets | `.env` files via `config.ts` | all services | environment only |

There is no direct data path from the browser to Pinecone, Ollama, or the SQLite files, and no credential is ever sent to the browser.
