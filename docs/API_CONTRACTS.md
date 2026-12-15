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

Base: `http://127.0.0.1:4000`. CORS allows only `http://127.0.0.1:5500` by default. In local development the frontend server proxies `/health` and `/api/*` from port 5500 to this base, so the browser only calls its own origin. `BACKEND_URL` can override the proxy target. NDJSON streaming responses are forwarded without buffering.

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

Returns `{ data: { document, chunks } }`, where `chunks` is the indexed chunk count. Unknown IDs return 404. Only uploaded files (`sourceType: "file"`) are listed and deletable here; the business profile and memories are managed through their own routes.

### `POST /api/documents/upload`

Body: `{ "fileName": "sales.csv", "contentBase64": "...", "replace"?: false }`. Accepted extensions are `.pdf`, `.docx`, `.txt`, `.xlsx`, `.csv`; each file is capped at 25 MB. The response is `201` with the ingestion result and document record.

Identical content (SHA-256 checksum) is rejected with `409 CONFLICT` unless `replace: true` is supplied. The error details include `existingDocument` so the UI can ask before replacing:

```json
{
  "requestId": "uuid-v4",
  "error": {
    "code": "CONFLICT",
    "message": "A document with identical content already exists",
    "details": { "existingDocument": { "id": "...", "name": "sales.csv" } }
  }
}
```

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

### Business profile

- `GET /api/business/profile` → `{ data: { profile: { data, version, updatedAt }, completeness } }`.
- `PUT /api/business/profile` with any subset of the ten profile fields. The patch is merged with the stored profile, persisted, and re-indexed as the virtual document `business-profile`. The response also includes `indexing: { indexed, chunkCount, error }`; a failed index does not discard the saved profile.
- `DELETE /api/business/profile` clears the profile and de-indexes the virtual document.

Profile fields: `businessName`, `overview`, `category`, `productsServices`, `targetAudience`, `objectives`, `challenges`, `competitors`, `pricingPositioning`, `additionalInformation`.

### Memories

- `GET /api/memory?status=&category=` → `{ data: { memories, categories } }`. Statuses: `candidate`, `active`, `conflict`, `rejected`, `superseded`, `deleted`.
- `GET /api/memory/:id` → `{ data: { memory } }`; 404 when unknown.
- `PATCH /api/memory/:id` with `{ statement?, category?, confidence?, status? }` → persists the change and best-effort re-indexes it.
- `DELETE /api/memory/:id` → soft-deletes and de-indexes the memory.
- `POST /api/memory/analyze` with `{ conversationId, assistantMessageId, messages }` → validates user-message evidence, deduplicates, detects contradictions/corrections, and persists candidate/active memories. Repeated calls for the same assistant message are idempotent.

Only `active` memories are indexed for retrieval. Candidate and conflict memories require review.

### Strategies

- `GET /api/strategies?category=&limit=` → `{ data: { strategies, categories } }`.
- `POST /api/strategies/generate` with `{ category, focus? }` → `201` with `{ data: { strategy } }`. Categories: `sales_growth`, `product_strategy`, `customer_retention`, `inventory_optimization`, `marketing_strategy`.
- `GET /api/strategies/:id` → `{ data: { strategy } }`; `DELETE /api/strategies/:id` → `{ data: { id, deleted: true } }`.

Generated strategies contain traceable `evidence` and `sourceRefs`. Numeric claims must match retrieved source text; otherwise the result is persisted with `evidenceStatus: "insufficient"`, empty evidence, and a `missingInformation` list.

### `GET /api/dashboard`

Merges the AI Engine knowledge summary with backend-owned conversation counts:

```json
{
  "data": {
    "knowledge": {
      "profile": { "configured": true, "completeness": 40, "indexed": true },
      "documents": { "total": 2, "indexed": 2, "processing": 0, "failed": 0, "chunks": 12 },
      "folders": [
        {
          "id": "spreadsheets",
          "name": "Spreadsheets",
          "description": "CSV and XLSX business data",
          "fileCount": 1,
          "indexedCount": 1,
          "chunks": 10,
          "bytes": 4096,
          "files": [
            { "id": "doc-1", "name": "orders.csv", "relativePath": "orders.csv", "fileType": "csv", "status": "indexed", "chunks": 10, "bytes": 4096, "indexedAt": "...", "updatedAt": "...", "shareOfFolder": 1 }
          ]
        }
      ],
      "memories": { "total": 3, "active": 1, "needsReview": 2, "byStatus": {}, "byCategory": {} },
      "strategies": { "total": 1, "sufficient": 1, "insufficient": 0, "byCategory": {}, "latestByCategory": [] }
    },
    "conversations": { "conversations": 4, "messages": 21, "latestConversationAt": "..." }
  }
}
```

Counts come only from persisted records; the route does not estimate or fabricate state. An AI Engine failure is returned as an upstream error.

`folders` groups every non-deleted uploaded file into stable folders by file type (`spreadsheets`, `pdf`, `word`, `text`, plus an `other` folder for unsupported types). Each folder reports `fileCount`, `indexedCount`, aggregate `chunks`/`bytes`, and a `files` array with per-file analytics (`chunks`, `status`, `bytes`, `shareOfFolder`). Soft-deleted rows are excluded from both `documents` totals and `folders`.

### `GET /api/analytics`

Categorised analytics of indexed knowledge. Pinecone record counts come from `describeIndexStats()`; every other number is aggregated from SQLite records. No value is estimated.

```json
{
  "data": {
    "generatedAt": "2026-12-11T07:30:00.000Z",
    "pinecone": {
      "indexName": "knowledge-ai",
      "totalRecordCount": 206,
      "dimension": 768,
      "namespaces": [{ "name": "__default__", "recordCount": 206 }]
    },
    "totals": {
      "indexedKnowledgeRecords": 206,
      "indexedKnowledgeChunks": 206,
      "uploadedFiles": 7,
      "indexedFiles": 6,
      "profileConfigured": true,
      "profileCompleteness": 100,
      "memories": 3,
      "activeMemories": 2,
      "strategies": 5
    },
    "categories": {
      "sourceType": [{ "category": "Uploaded files", "key": "file", "documents": 7, "indexed": 6, "chunks": 194 }],
      "fileType": [{ "category": "PDF", "key": "pdf", "documents": 2, "indexed": 2, "chunks": 35 }],
      "documentStatus": [{ "category": "indexed", "count": 6 }],
      "memoryCategory": [{ "category": "goal", "label": "Goal", "total": 1, "active": 1, "pending": 0 }],
      "memoryStatus": [{ "category": "active", "count": 2 }],
      "strategyCategory": [{ "category": "sales_growth", "label": "Sales Growth", "total": 1, "sufficient": 1, "insufficient": 0, "latestAt": "..." }]
    },
    "topDocuments": [{ "id": "...", "name": "orders.csv", "fileType": "csv", "chunkCount": 10, "status": "indexed", "updatedAt": "..." }]
  }
}
```

Categories are always present in a stable order, even when empty, so the UI can render a consistent view. `topDocuments` is limited to the eight largest indexed files.

### `GET /api/insights`

Returns the deterministic business analytics view used by the dashboard. Every number is computed by the AI Engine from persisted `dataset_rows`; no LLM is involved and no value is estimated.

```json
{
  "data": {
    "generatedAt": "...",
    "datasets": [{ "datasetId": "doc-1", "datasetName": "orders.xlsx", "rowCount": 300, "revenue": 784065.05, "profit": 343420.05, "orders": 300, "averageOrderValue": 2613.55, "marginPercent": 43.8 }],
    "summary": { "datasetId": "doc-1", "datasetName": "orders.xlsx", "rowCount": 300, "columns": [], "revenue": 784065.05, "profit": 343420.05, "orders": 300, "averageOrderValue": 2613.55, "marginPercent": 43.8, "products": 18, "customers": 30, "categories": 7, "dateRange": { "from": "2025-01-02", "to": "2026-11-10" } },
    "topCategories": { "label": "Revenue by category", "groupBy": "Category", "columns": ["Category", "revenue", "profit", "orders"], "rows": [], "matchedRows": 300, "limited": false },
    "topProducts": { "label": "Revenue by product", "groupBy": "Product Name", "columns": ["Product Name", "revenue", "profit", "orders"], "rows": [], "matchedRows": 300, "limited": false },
    "trends": [{ "period": "2025-01", "revenue": 0, "profit": 0, "orders": 0 }],
    "insights": [{ "id": "category-selling-leader", "kind": "leader", "severity": "positive", "title": "Electronics is the highest-revenue category", "detail": "...", "datasetId": "doc-1", "datasetName": "orders.xlsx", "metric": "revenue", "value": 273274.5, "unit": "currency", "verified": true }],
    "suggestedFocus": [{ "id": "focus-grow-electronics", "title": "Protect and grow Electronics", "detail": "...", "basedOn": ["category-selling-leader"], "verified": false }]
  }
}
```

`insights` are verified findings (`verified: true`) computed from the data. `suggestedFocus` items are AI-style suggestions (`verified: false`) derived from those findings; the UI labels them separately.

### `POST /api/insights/query`

Executes one or more validated read-only aggregate queries against a persisted dataset. The LLM never runs these queries.

```json
{
  "datasetId": "doc-1",
  "query": {
    "label": "Profit by category",
    "groupBy": "Category",
    "metrics": [{ "op": "sum", "column": "Profit", "alias": "profit" }],
    "sort": { "key": "profit", "direction": "desc" },
    "limit": 3
  }
}
```

Use `queries: [...]` to run up to five queries in one request. Allowed `op`s: `sum`, `avg`, `min`, `max`, `count`, `count_distinct`. Every column is validated against the dataset schema; `sum`/`avg`/`min`/`max` require numeric columns, and rows are capped at 500 per query. Invalid columns, aggregations or sort keys return `400 INVALID_ANALYTICS_QUERY`. A missing dataset returns `404 NO_DATASETS` or `404 DATASET_NOT_FOUND`. Success returns `{ dataset, summary, results }`.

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

### `GET /ai/documents`, `GET /ai/documents/:id`, `DELETE /ai/documents/:id`, `POST /ai/documents/upload`

Lifecycle records, upload/duplicate handling and deletion, as exposed through the backend routes.

### Business, memory, strategy and dashboard routes

The AI Engine exposes the same business/memory/strategy/dashboard/analytics/insights payloads under `/ai/business`, `/ai/memory`, `/ai/strategies`, `/ai/dashboard`, `/ai/analytics` and `/ai/insights` (plus `POST /ai/insights/query`). They are internal-only and are proxied by the backend routes above.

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
  sourceType: 'file' | 'business_profile' | 'business_memory';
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
