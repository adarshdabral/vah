import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { syncDocuments } from './ingestion/pipeline.js';
import { closeRuntime, createRuntime } from './runtime.js';

const config = loadConfig();
const runtime = createRuntime(config);
const app = createApp({ config, runtime });
let syncing = false;
let pollTimer: NodeJS.Timeout | null = null;

async function runAutoSync(reason: 'startup' | 'poll'): Promise<void> {
  if (syncing) return;
  syncing = true;
  try {
    const summary = await syncDocuments(config, runtime.store, runtime.embedder, runtime.vectorStore);
    const changed = summary.added + summary.updated + summary.deleted + summary.failed;
    if (reason === 'startup' || changed > 0) {
      process.stdout.write(`${JSON.stringify({
        ts: new Date().toISOString(),
        level: 'info',
        service: 'ai-engine',
        event: 'auto_ingest',
        reason,
        ...summary
      })}\n`);
    }
  } catch (error) {
    process.stderr.write(`${JSON.stringify({
      ts: new Date().toISOString(),
      level: 'error',
      service: 'ai-engine',
      event: 'auto_ingest_failed',
      reason,
      error: error instanceof Error ? error.message : String(error)
    })}\n`);
  } finally {
    syncing = false;
  }
}

const server = app.listen(config.PORT, config.HOST, () => {
  process.stdout.write(`${JSON.stringify({
    ts: new Date().toISOString(),
    level: 'info',
    service: 'ai-engine',
    url: `http://${config.HOST}:${config.PORT}`
  })}\n`);

  if (config.AUTO_INGEST_ON_START) {
    void runAutoSync('startup');
  }
  if (config.AUTO_INGEST_POLL_MS > 0) {
    pollTimer = setInterval(() => {
      void runAutoSync('poll');
    }, config.AUTO_INGEST_POLL_MS);
    pollTimer.unref();
  }
});

function shutdown(): void {
  if (pollTimer) clearInterval(pollTimer);
  server.close(() => {
    closeRuntime(runtime);
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
