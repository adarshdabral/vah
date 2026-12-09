# Troubleshooting

## Analytics won't start / `SyntaxError` in FastAPI route
- Ensure `mapping`/`activate` form params in `analytics/app/routers/datasets.py` have defaults before `file: UploadFile = File(...)` style ordering issues.
- Run: `.\.venv\Scripts\python -m uvicorn app.main:app --host 127.0.0.1 --port 8000` from `analytics/`.

## Backend/AI `tsx watch` fails with esbuild host/binary mismatch
- Symptom: `Host version "0.x" does not match binary version "0.y"`.
- Preserve existing alignment. Check `node_modules/.cache-esbuild/025` or installed esbuild versions. Do not blindly reinstall.
- If needed, align local esbuild package metadata/binaries consistently across workspace.

## `Invalid chat request`
- Ensure frontend sends `message` as non-empty string.
- `conversationId` and `requestId` should be omitted or valid string; null/empty are accepted by current schema normalization.
- Backend returns `400 VALIDATION_ERROR` with details; check browser Network response.

## `STALE_DATASET` (409)
- Conversation belonged to a previous dataset. After dataset replacement, start a new chat. Frontend handles this by resetting conversation context.

## Playwright fails to launch
- Config uses `channel: "chrome"`, headless, trace/video off.
- Verify Chrome exists: `C:\Program Files\Google\Chrome\Application\chrome.exe`.
- If Playwright reports missing artifacts, install required browser or use installed Chrome channel. Avoid deleting `ms-playwright/__dirlock` while install is active.

## Pinecone shows `not_checked`
- `/health` does not actively probe Pinecone by default. Use `npx tsx scripts/verify-pinecone.ts` with configured `ai/.env` for live isolation check.

## Dataset upload fails
- Supported: CSV, XLSX, XLS. Max 25MB.
- Mapping must include required fields (revenue, or quantity+unit_price depending on schema mapping). Check preview endpoint response and quality issues.

## Ports already in use
- Check: `Get-NetTCPConnection -LocalPort 4000,5000,5500,8000`
- Stop only the conflicting process you own.
