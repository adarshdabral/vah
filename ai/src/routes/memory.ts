import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { AppError } from '../errors.js';
import {
  MEMORY_CATEGORIES,
  MEMORY_CATEGORY_LABELS,
  normalizeStatement
} from '../memory/extractor.js';
import { analyzeConversation, indexMemory } from '../memory/service.js';
import type { Runtime } from '../runtime.js';
import { success } from '../responses.js';
import type { MemoryStatus } from '../storage/database.js';

const MEMORY_STATUSES = [
  'candidate',
  'active',
  'conflict',
  'rejected',
  'superseded',
  'deleted'
] as const;

const analyzeSchema = z.object({
  conversationId: z.string().min(1).max(200),
  assistantMessageId: z.string().min(1).max(200),
  messages: z.array(z.object({
    id: z.string().min(1).max(200),
    role: z.enum(['user', 'assistant']),
    content: z.string().max(20000)
  })).max(100)
});

const patchSchema = z.object({
  statement: z.string().min(3).max(1500).optional(),
  category: z.enum(MEMORY_CATEGORIES).optional(),
  confidence: z.number().min(0).max(1).optional(),
  status: z.enum(MEMORY_STATUSES).optional()
}).strict();

function presentMemory(memory: ReturnType<Runtime['store']['getMemory']>) {
  if (!memory) return null;
  return {
    ...memory,
    categoryLabel: MEMORY_CATEGORY_LABELS[memory.category as keyof typeof MEMORY_CATEGORY_LABELS] ?? memory.category
  };
}

export function createMemoryRouter(runtime: Runtime) {
  const router = Router();

  router.post('/analyze', async (req: Request, res: Response) => {
    const parsed = analyzeSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid memory analysis request', parsed.error.issues);
    }

    const result = await analyzeConversation(
      parsed.data,
      runtime.config,
      runtime.store,
      runtime.embedder,
      runtime.vectorStore
    );
    res.json(success(req.requestId, {
      run: result.run,
      created: result.created.map((memory) => presentMemory(memory)),
      skipped: result.skipped
    }));
  });

  router.get('/', (req: Request, res: Response) => {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;

    if (status && status !== 'all' && !(MEMORY_STATUSES as readonly string[]).includes(status)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid memory status');
    }
    if (category && !(MEMORY_CATEGORIES as readonly string[]).includes(category)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid memory category');
    }

    const filter: { status?: MemoryStatus; category?: string } = {};
    if (status && status !== 'all') filter.status = status as MemoryStatus;
    if (category) filter.category = category;

    const memories = runtime.store.listMemories(filter)
      .filter((memory) => status === 'all' || memory.status !== 'deleted')
      .map((memory) => presentMemory(memory));

    res.json(success(req.requestId, {
      memories,
      categories: MEMORY_CATEGORIES.map((value) => ({ value, label: MEMORY_CATEGORY_LABELS[value] }))
    }));
  });

  router.get('/:id', (req: Request, res: Response) => {
    const memory = runtime.store.getMemory(String(req.params.id));
    if (!memory) throw new AppError(404, 'NOT_FOUND', 'Memory not found');
    res.json(success(req.requestId, { memory: presentMemory(memory) }));
  });

  router.patch('/:id', async (req: Request, res: Response) => {
    const memory = runtime.store.getMemory(String(req.params.id));
    if (!memory) throw new AppError(404, 'NOT_FOUND', 'Memory not found');

    const parsed = patchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid memory update', parsed.error.issues);
    }
    if (Object.keys(parsed.data).length === 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'No memory changes supplied');
    }

    const next = {
      ...memory,
      ...parsed.data,
      normalizedStatement: parsed.data.statement
        ? normalizeStatement(parsed.data.statement)
        : memory.normalizedStatement,
      updatedAt: new Date().toISOString(),
      version: memory.version + 1
    };
    runtime.store.saveMemory(next);
    const indexing = await indexMemory(next, runtime.config, runtime.store, runtime.embedder, runtime.vectorStore);

    res.json(success(req.requestId, { memory: presentMemory(next), indexing }));
  });

  router.delete('/:id', async (req: Request, res: Response) => {
    const memory = runtime.store.getMemory(String(req.params.id));
    if (!memory) throw new AppError(404, 'NOT_FOUND', 'Memory not found');

    const deleted = {
      ...memory,
      status: 'deleted' as const,
      updatedAt: new Date().toISOString(),
      version: memory.version + 1
    };
    runtime.store.saveMemory(deleted);
    await indexMemory(deleted, runtime.config, runtime.store, runtime.embedder, runtime.vectorStore);

    res.json(success(req.requestId, { memory: presentMemory(deleted), deleted: true }));
  });

  return router;
}
