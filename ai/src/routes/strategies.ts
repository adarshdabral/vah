import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { AppError } from '../errors.js';
import type { Runtime } from '../runtime.js';
import { success } from '../responses.js';
import {
  generateStrategy,
  isStrategyCategory,
  STRATEGY_CATEGORIES
} from '../strategy/generator.js';

const generateSchema = z.object({
  category: z.string().min(1),
  focus: z.string().max(2000).optional()
}).strict();

export function createStrategiesRouter(runtime: Runtime) {
  const router = Router();

  router.get('/', (req: Request, res: Response) => {
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;

    if (category && !isStrategyCategory(category)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid strategy category');
    }
    if (limit !== undefined && (!Number.isFinite(limit) || limit < 1 || limit > 500)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid strategy limit');
    }

    const strategies = runtime.store.listStrategies({
      ...(category ? { category } : {}),
      ...(limit ? { limit: Math.floor(limit) } : {})
    });

    res.json(success(req.requestId, {
      strategies,
      categories: STRATEGY_CATEGORIES
    }));
  });

  router.post('/generate', async (req: Request, res: Response) => {
    const parsed = generateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid strategy request', parsed.error.issues);
    }
    if (!isStrategyCategory(parsed.data.category)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid strategy category');
    }

    let result;
    try {
      result = await generateStrategy(
        { category: parsed.data.category, focus: parsed.data.focus },
        runtime.config,
        runtime.store,
        runtime.embedder,
        runtime.vectorStore
      );
    } catch (error) {
      throw new AppError(
        502,
        'UPSTREAM_ERROR',
        `Strategy generation failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }

    runtime.store.saveStrategy(result.strategy);
    res.status(201).json(success(req.requestId, {
      strategy: result.strategy
    }));
  });

  router.get('/:id', (req: Request, res: Response) => {
    const strategy = runtime.store.getStrategy(String(req.params.id));
    if (!strategy) throw new AppError(404, 'NOT_FOUND', 'Strategy not found');
    res.json(success(req.requestId, { strategy }));
  });

  router.delete('/:id', (req: Request, res: Response) => {
    const strategy = runtime.store.getStrategy(String(req.params.id));
    if (!strategy) throw new AppError(404, 'NOT_FOUND', 'Strategy not found');
    runtime.store.deleteStrategy(strategy.id);
    res.json(success(req.requestId, { id: strategy.id, deleted: true }));
  });

  return router;
}
