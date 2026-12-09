# CommercePilot AI

Local-first e-commerce BI and decision-support app built on the existing KnowledgeAI RAG stack. It preserves the original Ollama/Pinecone document/chat foundation and adds SQLite-backed dataset analytics, a FastAPI analytics engine, and a React dashboard/workspace.

## Stack

| Layer | Tech | Default |
|---|---|---|
| Frontend | React 18, TypeScript, Vite, Tailwind, React Router, Recharts, Lucide | `http://127.0.0.1:5500` |
| Backend | Node.js, Express, TypeScript, Zod, better-sqlite3, multer | `http://127.0.0.1:4000` |
| AI Engine | Node.js, Express, TypeScript, Ollama, Pinecone SDK | `http://127.0.0.1:5000` |
| Analytics | Python 3.12, FastAPI, Pandas, NumPy, OpenPyXL, scikit-learn, SQLite | `http://127.0.0.1:8000` |
| LLM | Ollama `qwen3.5:4b` (chat) + `nomic-embed-text` (embeddings) | `http://127.0.0.1:11434` |
| Vector DB | Pinecone (configured index) | external |

## Features

- **Data Workspace (`/`)**: upload CSV/XLSX/XLS, preview, mapping, validation, activate one dataset at a time.
- **Dashboard (`/dashboard`)**: KPIs, filters, trends, top/bottom products, category/region/channel charts, RFM, anomalies, recommendations, 30-day forecast.
- **AI Analyst (`/chat`)**: NDJSON streaming chat. Numerical answers are computed deterministically from SQLite/Python analytics; Ollama handles natural-language explanation; Pinecone RAG supports indexed document context. Facts/predictions/recommendations/hypotheses are labeled.
- **Dataset replacement safety**: activation replaces previous active dataset data, clears/invalidates conversations, triggers AI previous-dataset vector cleanup. Failed AI activation rolls back analytics activation. Stale conversations return `409 STALE_DATASET`.

## Windows setup

### Prerequisites
- Node.js 22+ (tested with Node 26 on Windows; preserve existing esbuild/Vitest alignment)
- Python 3.12
- Ollama running with `qwen3.5:4b` and `nomic-embed-text`
- Pinecone credentials for live vector isolation verification (optional for analytics-only local checks)

### Install
```powershell
cd D:\Programsah
npm install
python -m venv .venv
.\.venv\Scripts\python -m pip install -r analyticsequirements.txt
npx -w frontend playwright install chrome # optional; e2e uses installed Chrome channel
```

### Env files
Copy examples and fill secrets locally (never commit real `.env`):
```powershell
Copy-Item backend\.env.example backend\.env
Copy-Item ai\.env.example ai\.env
Copy-Item analytics\.env.example analytics\.env
Copy-Item frontend\.env.example frontend\.env
```

### Run (separate terminals)
```powershell
cd D:\Programsahnalytics
..\.venv\Scripts\python -m uvicorn app.main:app --host 127.0.0.1 --port 8000

cd D:\Programsah
npm run dev:ai

cd D:\Programsah
npm run dev:backend

cd D:\Programsah
npm run dev:frontend
```

## Verification commands

```powershell
npm run typecheck
npm run build
npm run build -w frontend
npm test -w backend
npm test -w ai
.\.venv\Scripts\python -m pytest analytics/tests -q
npx -w frontend playwright test --reporter=list
npx tsx scripts/verify-pinecone.ts
```

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/API_CONTRACTS.md](docs/API_CONTRACTS.md)
- [docs/DATABASE_GUIDE.md](docs/DATABASE_GUIDE.md)
- [docs/WINDOWS_SETUP.md](docs/WINDOWS_SETUP.md)
- [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md)
- [docs/VERIFICATION_REPORT.md](docs/VERIFICATION_REPORT.md)

## Security / repo hygiene

- Do not commit `.env` files or credentials.
- `.gitignore` excludes env files, storage DBs, Playwright reports, venv, build artifacts.
- Preserve existing Node/esbuild/Vitest alignment; avoid blind reinstalls.
