import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { closeRuntime, createRuntime } from './runtime.js';

const config = loadConfig();
const runtime = createRuntime(config);
const app = createApp({ config, runtime });

const server = app.listen(config.PORT, config.HOST, () => {
  process.stdout.write(`${JSON.stringify({
    ts: new Date().toISOString(),
    level: 'info',
    service: 'ai-engine',
    url: `http://${config.HOST}:${config.PORT}`
  })}\n`);
});

function shutdown(): void {
  server.close(() => {
    closeRuntime(runtime);
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
