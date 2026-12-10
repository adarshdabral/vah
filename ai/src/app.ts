import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { checkOllama as checkOllamaClient } from './clients/ollama.js';
import type { Config } from './config.js';
import { AppError } from './errors.js';
import { errorHandler } from './middleware/error-handler.js';
import { requireInternalToken } from './middleware/internal-auth.js';
import { logger } from './middleware/logger.js';
import { requestId } from './middleware/request-id.js';
import { createChatRouter } from './routes/chat.js';
import { createDocumentsRouter } from './routes/documents.js';
import { createHealthRouter } from './routes/health.js';
import { createSettingsRouter } from './routes/settings.js';
import { createRuntime, type Runtime } from './runtime.js';

type AppOptions = {
  config: Config;
  runtime?: Runtime;
  checkOllama?: () => Promise<boolean>;
};

export function createApp(options: AppOptions): Express {
  const runtime = options.runtime ?? createRuntime(options.config);
  const app = express();

  app.disable('x-powered-by');
  app.use(requestId);
  app.use(logger);
  app.use(express.json({ limit: '40mb' }));

  const checkOllama = options.checkOllama ?? (() => checkOllamaClient(runtime.config));
  app.use('/health', createHealthRouter(runtime, checkOllama));

  const internal = express.Router();
  internal.use(requireInternalToken(runtime.config));
  internal.use('/chat', createChatRouter(runtime));
  internal.use('/documents', createDocumentsRouter(runtime));
  internal.use('/settings', createSettingsRouter(runtime));
  app.use('/ai', internal);

  app.use((_req: Request, _res: Response, next: NextFunction) => {
    next(new AppError(404, 'NOT_FOUND', 'Route not found'));
  });
  app.use(errorHandler);

  return app;
}
