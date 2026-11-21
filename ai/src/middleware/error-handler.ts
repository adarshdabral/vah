import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../errors.js';
import { failure } from '../responses.js';

export function errorHandler(error: unknown, req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) {
    next(error);
    return;
  }

  const appError = error instanceof AppError
    ? error
    : new AppError(500, 'INTERNAL_ERROR', 'Unexpected server error');

  if (!(error instanceof AppError)) {
    process.stderr.write(`${JSON.stringify({
      ts: new Date().toISOString(),
      level: 'error',
      service: 'ai-engine',
      requestId: req.requestId,
      error: error instanceof Error ? error.message : String(error)
    })}\n`);
  }

  const body = failure(req.requestId, {
    code: appError.code,
    message: appError.message,
    ...(appError.details === undefined ? {} : { details: appError.details })
  });

  res.status(appError.status).json(body);
}
