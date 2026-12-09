# Verification Report (CommercePilot AI)

Date: 2026-11-22 (local run, Windows, branch `feat/commercepilot-ai`)

## Environment
- Node: v26.13.0
- Python: 3.12.10 (workspace `.venv`)
- Ollama: running, models present: `qwen3.5:4b`, `nomic-embed-text`
- Services: Analytics `127.0.0.1:8000`, AI `127.0.0.1:5000`, Backend `127.0.0.1:4000`, Frontend `127.0.0.1:5500`

## Commands executed (actual)

| Command | Result |
|---|---|
| `npm run typecheck` | PASS |
| `npm run build` | PASS |
| `npm run build -w frontend` | PASS (Vite chunk-size warning only) |
| `npm test -w backend` | PASS (5 files, 16 tests) |
| `npm test -w ai` | PASS (14 files, 47 tests) |
| `.\.venv\Scripts\python -m pytest analytics/tests -q` | PASS (7 tests) |
| `npx -w frontend playwright test --reporter=list` | PASS (1 test, Chrome channel) |
| `npx tsx scripts/verify-pinecone.ts` | PASS (live Pinecone isolation check) |

## Live API smoke

| Check | Result |
|---|---|
| `GET /health` analytics/ai/backend | PASS; AI reports `ollama: ok`, `pinecone: not_checked`; backend reports `aiEngine: ok`, `analytics: ok` |
| Chat "How is revenue trending over time?" | PASS, 200 NDJSON (no "Invalid chat request") |
| Chat "Give me an executive summary of this dataset." | PASS, 200 NDJSON |
| 8 required analytical questions (active 300-order dataset) | PASS, 200, deterministic analytics answers, grounded validation true |
| Follow-up chat (`What about the average order value?`) | PASS, same conversation ID |
| Stale dataset rejection | PASS, `409 STALE_DATASET` after dataset replacement |

## Known-answer / 300-order independent verification

Source fixture: `tests/fixtures/ecommerce_dummy_300_orders.xlsx` (copied from local Desktop source for repeatable tests; not committed as secret).

| Metric | Source fixture | SQLite | Dashboard/API | Match |
|---|---:|---:|---:|---|
| Total revenue | 784065.05 | 784065.05 | 784065.05 | PASS |
| Total orders | 300 | 300 | 300 | PASS |
| Avg order value | 2613.550166666667 | 2613.550166666667 | 2613.550166666667 | PASS |
| Revenue growth % (last vs prev month) | -4.057309415118211 | -4.057309415118195 | -4.057309415118195 | PASS |
| Customers | 30 | 30 | 30 | PASS |
| Repeat customer rate % | 100.0 | 100.0 | 100.0 | PASS |
| Top 5 products | Smart Watch, Coffee Maker, Bluetooth Speaker, Running Shoes, Backpack | same | same | PASS |
| Forecast (30-day) | available, linear_regression_trend, MAE 2074.13, RMSE 2553.40, downward | n/a | available in API | PASS |

## Dataset lifecycle / safety

| Check | Result |
|---|---|
| One active dataset at a time / replacement cleanup | PASS (analytics tests + live upload) |
| Concurrent uploads -> single active dataset invariant | PASS (`analytics/tests/test_lifecycle.py`) |
| Idempotent activation | PASS |
| Rollback activation restores previous active | PASS (analytics test) |
| AI activation hook failure rolls back analytics + preserves conversations | PASS (`backend/tests/dataset-lifecycle.test.ts`) |
| Stale conversation rejection | PASS (`409 STALE_DATASET`) |
| Conversation invalidation on replacement | PASS (sessions/messages cleared/invalidated; stale ID rejected) |

## Pinecone (live)

| Check | Result |
|---|---|
| AI health pinecone | `not_checked` (config present; no active probe in health) |
| Dedicated isolation script `scripts/verify-pinecone.ts` | PASS. Upserted isolated `test_ds_A_*` and `test_ds_B_*` vectors; `deleteByFilter(datasetId=A)` removed A only; B remained queryable; B cleaned up after test. No unrelated vectors targeted. |

## Browser E2E (Playwright, Chrome channel)

| Check | Result |
|---|---|
| Workspace load/upload/mapping/activate | PASS |
| Dashboard KPIs/charts visible | PASS |
| Chat send/stream/answer | PASS |
| Dataset replacement reflected in dashboard | PASS |
| Mobile viewport navigation smoke | PASS |

## Known gaps / blockers

- Pinecone health endpoint reports `not_checked` (by design). Live isolation is verified via script, but not via `/health` deep probe.
- Frontend bundle >500kB warning (performance optimization not required for correctness).
- `ms-playwright` local dirlock/artifacts were previously unstable; E2E currently runs via installed Chrome channel with trace/video disabled.
- Repo has pre-existing uncommitted work; this report does not commit/push.
