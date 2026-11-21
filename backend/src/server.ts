import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { ConversationStore } from './storage/conversations.js';

const config = loadConfig();
const store = new ConversationStore(config.STORAGE_DB_PATH);
const app = createApp({ config, store });

const server = app.listen(config.PORT, config.HOST, () => {
  process.stdout.write(`${JSON.stringify({
    ts: new Date().toISOString(),
    level: 'info',
    service: 'backend',
    url: `http://${config.HOST}:${config.PORT}`
  })}\n`);
});

function shutdown(): void {
  server.close(() => {
    store.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
