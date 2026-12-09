# API contracts (implemented)

These are the contracts of the running services. Tests cover the shapes described here.

## 1. General conventions

- JSON request/response bodies except chat, which emits newline-delimited JSON (NDJSON).
- Every non-streaming response has the shape `{ requestId, data }` or `{ requestId, error }`.
- The backend generates a request ID and forwards it as `X-Request-ID`; the caller may supply a matching allowed value.
- Backend → AI Engine requests carry `Authorization: Bearer <AI_ENGINE_TOKEN>`; the browser never receives this token.
- Error codes: `VALIDATION_ERROR` (400), `UNAUTHORIZED` (401), `NOT_FOUND` (404), `CONFLICT` (409), `UPSTREAM_TIMEOUT` (504), `UPSTREAM_ERROR` (502), `INGESTION_ERROR` (500), `INTERNAL_ERROR` (500). Stream errors use the `error` event with codes such as `STREAM_ERROR` and `INVALID_NDJSON`.

```json
{ "requestId": "uuid-v4", "data": {} }
```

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

Timeouts: backend → AI Engine request timeout is `AI_REQUEST_TIMEOUT_MS` (default 120 s); AI Engine → Ollama timeout is `OLLAMA_REQUEST_TIMEOUT_MS` (default 120 s). The backend health check uses a 2 s timeout.

## 2. Backend public API

Base: `http://127.0.0.1:4000`. CORS allows `FRONTEND_ORIGIN` (default `http://127.0.0.1:5500`). Frontend proxies `/health` and `/api/*` in dev. NDJSON chat responses are forwarded without buffering.

### CommercePilot dataset endpoints

- `GET /api/datasets/active` -> `{ data: { dataset } }`
- `GET /api/datasets` -> list datasets
- `POST /api/datasets/preview` multipart `file`, optional `mapping` JSON string -> preview/profile/quality/inferred mapping
- `POST /api/datasets/upload` multipart `file`, optional `mapping`, optional `activate=true|false` -> ingest + optional activation
- `POST /api/datasets/:id/activate` -> activate existing dataset
- `GET /api/datasets/dashboard?date_from&date_to&region&category&channel` -> KPIs, charts, tables, RFM, anomalies, recommendations
- `GET /api/datasets/forecast?horizon=30` -> forecast payload
- `GET /api/datasets/:id/chat-context?q=...` -> analytics context for AI

### Chat

`POST /api/chat` body: `{ message, conversationId?, history? }`. `conversationId` may be omitted/null/empty. Returns NDJSON events: `start`, `status`, `token`, `sources`, `complete`, `error`. `409 STALE_DATASET` is returned when conversation belongs to previous dataset and active dataset has changed.

### `GET /health`

```json
{
  "requestId": "uuid-v4",
  "data": {
    "status": "ok",
    "service": "backend",
    "uptimeSeconds": 12.3,
    "aiEngine": "ok"
  }
}
```

`aiEngine` is `ok` or `unavailable`.

### `POST /api/chat`

Request:

```json
{
  "message": "What does the handbook say about eligibility?",
  "conversationId": "optional-session-id",
  "history": [{ "role": "user", "content": "..." }]
}
```

`message` is required (1–8000 chars). `history` is optional and capped at 40 turns of at most 20000 chars each. When omitted, stored conversation history is used. `conversationId` may contain letters, digits, dot, underscore, and hyphen (1–128 chars).

Response headers: `Content-Type: application/x-ndjson; charset=utf-8`, `X-Conversation-ID`, `X-Request-ID`, `Cache-Control: no-cache, no-transform`.

NDJSON events, in order:

```json
{"type":"start","requestId":"req-1"}
{"type":"status","stage":"intent","message":"QUESTION_ANSWERING"}
{"type":"status","stage":"evidence","message":"Evidence accepted: evidence accepted"}
{"type":"token","content":"Employees must "}
{"type":"token","content":"complete probation [S1]."}
{"type":"sources","sources":[{"documentId":"...","documentName":"employee-handbook.txt","pageNumber":null,"chunkId":"...","excerpt":"...","score":0.699}]}
{"type":"complete","data":{"answer":"...","intent":"QUESTION_ANSWERING","abstained":false,"sources":[],"validation":{"evidenceSufficient":true,"grounded":true,"conflictDetected":false}}}
```

`status` and `token` events may repeat; `sources` may be omitted for non-document paths. Failure paths emit `{"type":"error","error":{"code":"...","message":"..."}}`. The stream is always terminated by the backend.

### `GET /api/documents`

```json
{ "requestId": "uuid-v4", "data": { "documents": [{ "id": "...", "name": "handbook.txt", "status": "indexed", "chunkCount": 1, "error": null }] } }
```

### `GET /api/documents/:id`

Returns `{ data: { document, chunks } }`, where `chunks` is the indexed chunk count. Unknown IDs return 404.

### `POST /api/documents/sync`

Optional body `{ "documentIds": ["..."] }` restricts the sync; `{}` means full discovery.

```json
{ "requestId": "uuid-v4", "data": { "discovered": 3, "added": 0, "updated": 0, "unchanged": 3, "failed": 0, "deleted": 0, "documents": [] } }
```

### `DELETE /api/documents/:id`

```json
{ "requestId": "uuid-v4", "data": { "documentId": "...", "status": "deleted" } }
```

Vectors are removed before the lifecycle record is updated. Unknown IDs return 404.

### Conversations

- `GET /api/conversations` → `{ data: { conversations: [...] } }`
- `POST /api/conversations` with optional `{ "conversationId": "..." }` → 201 with `{ data: { conversation } }`
- `GET /api/conversations/:id/messages` → `{ data: { messages: [...] } }`, 404 if unknown
- `DELETE /api/conversations/:id` → `{ data: { conversationId, status: "deleted" } }`

## 3. AI Engine internal API

Base: `http://127.0.0.1:5000`. All `/ai/*` routes require the bearer token. Bound to loopback only.

### `GET /health`

```json
{
  "requestId": "uuid-v4",
  "data": {
    "status": "ok",
    "service": "ai-engine",
    "uptimeSeconds": 3.2,
    "ollama": "ok",
    "pinecone": "not_checked",
    "generationModel": "qwen3.5:4b",
    "embeddingModel": "nomic-embed-text",
    "embeddingDimension": null,
    "documentsDir": "/absolute/path/knowledge-ai/documents",
    "indexedDocuments": 3
  }
}
```

`pinecone` is `not_configured` when key/host are absent and `not_checked` otherwise — it never claims `ok` without a real check. `embeddingDimension` is intentionally `null` because the app does not currently probe it at runtime.

### `POST /ai/chat`

Accepts `{ message, history?, requestId? }` and returns the same NDJSON event sequence as `POST /api/chat`. Missing or invalid tokens return 401 before any stream is opened.

### `POST /ai/documents/sync`

Accepts `{ "documentIds"?: string[] }`. Returns the ingestion summary described above.

### `GET /ai/documents`, `GET /ai/documents/:id`, `DELETE /ai/documents/:id`

Lifecycle records and deletion, as exposed through the backend routes.

## 4. Shared result types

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

type ChatEvent =
  | { type: 'start'; requestId: string }
  | { type: 'status'; stage: string; message: string }
  | { type: 'token'; content: string }
  | { type: 'sources'; sources: SourceReference[] }
  | { type: 'complete'; data: ChatResult }
  | { type: 'error'; error: { code: string; message: string } };
```

`GENERAL_CONVERSATION` returns a restricted capability statement without citations. `OUT_OF_SCOPE`, `AMBIGUOUS`, and insufficient-evidence paths return explicit abstentions. Conflict detection is reported in `validation.conflictDetected` and in the answer text.
