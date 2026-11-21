import { timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Config } from '../config.js';
import { AppError } from '../errors.js';

function safeEqual(actual: string, expected: string): boolean {
  const left = Buffer.from(actual);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function requireInternalToken(config: Config) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const header = req.header('authorization') ?? '';
    if (!header.startsWith('Bearer ') || !safeEqual(header.slice(7), config.AI_ENGINE_TOKEN)) {
      next(new AppError(401, 'UNAUTHORIZED', 'Invalid internal authentication token'));
      return;
    }
    next();
  };
}
