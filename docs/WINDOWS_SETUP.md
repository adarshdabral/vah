# Windows Setup (CommercePilot AI)

## 1. Prerequisites

- Windows 10/11
- Node.js 22+ (repo tested with Node 26.13.0; preserve existing esbuild/Vitest alignment)
- Python 3.12
- Ollama installed and running on `127.0.0.1:11434`
- Git
- Optional for live Pinecone verification: valid `PINECONE_*` values in `ai/.env`

## 2. Install dependencies

```powershell
cd D:\Programsah
npm install

# Python analytics venv
python -m venv .venv
.\.venv\Scripts\python -m pip install --upgrade pip
.\.venv\Scripts\python -m pip install -r analyticsequirements.txt
```

## 3. Configure env files

Copy examples (never commit secrets):

```powershell
Copy-Item backend\.env.example backend\.env
Copy-Item ai\.env.example ai\.env
Copy-Item analytics\.env.example analytics\.env
Copy-Item frontend\.env.example frontend\.env
```

Required values:
- `backend/.env`: `AI_ENGINE_TOKEN`, `AI_ENGINE_URL=http://127.0.0.1:5000`, `ANALYTICS_ENGINE_URL=http://127.0.0.1:8000`
- `ai/.env`: same `AI_ENGINE_TOKEN`, `OLLAMA_CHAT_MODEL=qwen3.5:4b`, `OLLAMA_EMBEDDING_MODEL=nomic-embed-text`, Pinecone vars for live vector features
- `analytics/.env`: optional; defaults are fine

## 4. Pull Ollama models

```powershell
ollama pull qwen3.5:4b
ollama pull nomic-embed-text
```

## 5. Start services

Use separate terminals:

```powershell
# Analytics (8000)
cd D:\Programsahnalytics
..\.venv\Scripts\python -m uvicorn app.main:app --host 127.0.0.1 --port 8000

# AI Engine (5000)
cd D:\Programsah
npm run dev:ai

# Backend (4000)
cd D:\Programsah
npm run dev:backend

# Frontend (5500)
cd D:\Programsah
npm run dev:frontend
```

## 6. Smoke check

```powershell
Invoke-RestMethod http://127.0.0.1:8000/health
Invoke-RestMethod http://127.0.0.1:5000/health
Invoke-RestMethod http://127.0.0.1:4000/health
Invoke-WebRequest http://127.0.0.1:5500 -UseBasicParsing | Select-Object StatusCode
```

Open http://127.0.0.1:5500.
