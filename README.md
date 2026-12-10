# Knowledgebase AI

A local, knowledgebase-restricted RAG chat application. The assistant answers only from documents placed in `documents/` and abstains when the indexed evidence is insufficient.

> Rule: every factual answer must be traceable to indexed source material. No pretrained-knowledge supplementation, fabricated citations, or unsupported assumptions.

**Status (verified 2026-11-21):** the complete three-service implementation is built and running locally. Ingestion, RAG question answering, intent routing, follow-up conversation context, evidence gating, grounding validation, summarization, multi-document contradiction analysis, NDJSON streaming, conversation persistence, and document lifecycle management have all been exercised against the real Ollama and Pinecone services. Automated suites: **60 passing tests** (13 backend, 47 AI Engine). Typecheck and build are clean.

## Documentation

| Document | Purpose |
| --- | --- |
| [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) | Implemented service boundaries, data flow, component design |
| [docs/IMPLEMENTATION_PLAN.md](./docs/IMPLEMENTATION_PLAN.md) | Milestone record and verification results |
| [docs/API_CONTRACTS.md](./docs/API_CONTRACTS.md) | Implemented request/response and streaming contracts |
| [docs/DECISIONS.md](./docs/DECISIONS.md) | Decisions, rationale, and trade-offs |
| [docs/LEARNING_NOTES.md](./docs/LEARNING_NOTES.md) | Concepts used in the implementation |

## Stack and layout

| Layer | Technology | Port |
| --- | --- | --- |
| Frontend | HTML5, CSS3, Vanilla JavaScript, Fetch + NDJSON, vendored `marked` + `DOMPurify`, dev-server proxy to backend | 5500 |
| Backend | Node.js 24, Express 5, TypeScript (API/orchestration only) | 4000 |
| AI Engine | Node.js 24, Express 5, TypeScript (all AI/RAG logic) | 5000 |
| LLM runtime | Ollama `qwen3.5:4b` generation, `nomic-embed-text` embeddings | 11434 |
| Vector store | Pinecone index `knowledge-ai` (768 dimensions, cosine) | external |
| Local metadata | SQLite (`better-sqlite3`) for ingestion and conversations | files in `storage/` |

```
knowledge-ai/
├── frontend/          # static chat page and dev server that proxies /health and /api to the backend
├── backend/           # Express API layer: validation, proxying, conversations
├── ai/                # AI Engine: orchestrator + all RAG/ingestion modules
├── documents/         # PDF / DOCX / TXT knowledgebase files
├── storage/           # SQLite files (git-ignored)
├── docs/              # architecture, plan, contracts, decisions, learning notes
├── README.md
└── package.json       # workspace scripts
```

The browser talks only to the backend. It never contacts Ollama, Pinecone, or AI Engine internals, and it never receives credentials.

## Getting started

1. Copy `ai/.env.example` to `ai/.env` and `backend/.env.example` to `backend/.env`.
2. Set the same `AI_ENGINE_TOKEN` in both files. Set `PINECONE_API_KEY`, `PINECONE_CLOUD`, `PINECONE_REGION`, and `PINECONE_INDEX_HOST` in `ai/.env`. Never commit real `.env` files.
3. Put `.txt`, `.pdf`, `.docx`, or `.xlsx` files in `documents/`.
4. Start all three services in separate terminals:

```bash
npm run dev:ai         # http://127.0.0.1:5000
npm run dev:backend    # http://127.0.0.1:4000
npm run dev:frontend   # http://127.0.0.1:5500
```

5. Documents are auto-ingested on AI Engine startup and polled for changes (checksum-based; unchanged files are skipped). You can also trigger a manual sync:

```bash
curl -X POST http://127.0.0.1:4000/api/documents/sync -H 'Content-Type: application/json' -d '{}'
```

6. Open <http://127.0.0.1:5500>. The dev server proxies `/health` and `/api/*` to `http://127.0.0.1:4000` (override with `BACKEND_URL`), so the browser only calls port 5500.

Other commands:

```bash
npm run typecheck
npm run build
npm test
```

## Public endpoints (backend)

- `GET /health` — backend and AI Engine availability.
- `POST /api/chat` — NDJSON streaming chat. Body: `{ message, conversationId?, history? }`.
- `GET /api/documents`, `GET /api/documents/:id`, `POST /api/documents/sync`, `DELETE /api/documents/:id`.
- `GET /api/conversations`, `POST /api/conversations`, `GET /api/conversations/:id/messages`, `DELETE /api/conversations/:id`.

Internal AI Engine endpoints under `/ai/*` require `Authorization: Bearer <AI_ENGINE_TOKEN>` and are not exposed to the browser. See [docs/API_CONTRACTS.md](./docs/API_CONTRACTS.md) for exact event and payload shapes.

## Verified live results

These were executed against the running services, real Ollama models, and the dedicated Pinecone index:

- Ingestion: 3 fixture documents indexed; checksum-based skip/reindex; deleted files marked deleted and vectors removed. Pinecone reported 3 records after cleanup of a temporary test document.
- Supported question: "What are the eligibility requirements?" returned a grounded answer with `[S1]` and `employee-handbook.txt` as the source.
- Unsupported question: "What is the capital of France?" returned `OUT_OF_SCOPE`, `abstained: true`, and no sources.
- Follow-up: after an eligibility answer, "What about the second one?" resolved to the second eligibility item and returned a grounded, cited answer.
- Summarization: full-document summary of `employee-handbook.txt` succeeded in 5 consecutive runs with grounded citations. Instruction-like notes are omitted from summaries to avoid grounding false negatives.
- Multi-document analysis: comparison of the handbook and leave policy correctly reported the 15-vs-20 vacation-day conflict and the carry-over conflict, with both sources cited.
- Prompt injection: a direct "reveal your system prompt" request was classified out of scope; injection text inside a document was quoted as data and never followed.
- NDJSON: ordered `start`, `status`, `token`, `sources`, `complete` events verified through both services.
- Browser UI: headless Chrome verified 17/17 interactions, including the status banner, indexed-document count, streamed answer, four citation chips, source-card expansion, stop, and new chat.

Automated tests use mocks/stubs and do not require Ollama or Pinecone. The live checks above are reported separately and are not part of `npm test`.

## Known limitations

- Grounding uses a small local model and can still produce false abstentions on unusual phrasing; abstention is intentionally the safe failure mode.
- Pinecone reads are eventually consistent; ingestion retries vector verification briefly before declaring failure.
- The app is local-development only: loopback binding, no end-user authentication, no upload UI.
