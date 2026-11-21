import type { NextFunction, Request, Response } from 'express';

export function logger(req: Request, res: Response, next: NextFunction): void {
  const startedAt = process.hrtime.bigint();

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    process.stdout.write(`${JSON.stringify({
      ts: new Date().toISOString(),
      level: 'info',
      service: 'ai-engine',
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      status: res.statusCode,
      durationMs: Math.round(durationMs * 100) / 100
    })}\n`);
  });

  next();
}
