import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { checkAiEngine as checkAiEngineClient } from './clients/ai-engine.js';
import { type Config, loadConfig } from './config.js';
import { AppError } from './errors.js';
import { cors } from './middleware/cors.js';
import { errorHandler } from './middleware/error-handler.js';
import { logger } from './middleware/logger.js';
import { requestId } from './middleware/request-id.js';
import { createChatRouter } from './routes/chat.js';
import { createConversationsRouter } from './routes/conversations.js';
import { createDatasetsRouter } from './routes/datasets.js';
import { createDocumentsRouter } from './routes/documents.js';
import { createHealthRouter } from './routes/health.js';
import { ConversationStore } from './storage/conversations.js';

type AppOptions = {
  config?: Config;
  store?: ConversationStore;
  checkAiEngine?: () => Promise<boolean>;
};

export function createApp(options: AppOptions = {}): Express {
  const config = options.config ?? loadConfig();
  const store = options.store ?? new ConversationStore(config.STORAGE_DB_PATH);
  const app = express();

  app.disable('x-powered-by');
  app.use(requestId);
  app.use(cors(config));
  app.use(logger);
  app.use(express.json({ limit: '2mb' }));

  const checkAiEngine = options.checkAiEngine ?? (() => checkAiEngineClient(config));
  app.use('/health', createHealthRouter(checkAiEngine, config));
  app.use('/api/chat', createChatRouter(config, store));
  app.use('/api/datasets', createDatasetsRouter(config, store));
  app.use('/api/documents', createDocumentsRouter(config));
  app.use('/api/conversations', createConversationsRouter(store));

  app.use((_req: Request, _res: Response, next: NextFunction) => {
    next(new AppError(404, 'NOT_FOUND', 'Route not found'));
  });
  app.use(errorHandler);

  return app;
}
