import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { executeQuery, getBusinessAnalytics, summarizeDataset } from '../analytics/engine.js';
import { AppError } from '../errors.js';
import type { Runtime } from '../runtime.js';
import { success } from '../responses.js';

const metricSchema = z.object({
  op: z.enum(['sum', 'avg', 'min', 'max', 'count', 'count_distinct']),
  column: z.string().min(1).max(120).nullable().optional(),
  alias: z.string().min(1).max(40)
});

const querySchema = z.object({
  label: z.string().min(1).max(120),
  groupBy: z.string().min(1).max(120).nullable().optional(),
  metrics: z.array(metricSchema).min(1).max(6),
  filters: z.array(z.object({
    column: z.string().min(1).max(120),
    op: z.enum(['=', '!=', '>', '>=', '<', '<=', 'contains']),
    value: z.union([z.string().max(200), z.number()])
  })).max(5).optional(),
  sort: z.object({
    key: z.string().min(1).max(120),
    direction: z.enum(['asc', 'desc'])
  }).nullable().optional(),
  limit: z.number().int().min(1).max(100).nullable().optional()
});

const requestSchema = z.object({
  datasetId: z.string().min(1).max(200).optional(),
  query: querySchema.optional(),
  queries: z.array(querySchema).min(1).max(5).optional()
}).refine((value) => Boolean(value.query) !== Boolean(value.queries?.length), {
  message: 'Provide either a single query or a queries array'
});

/**
 * Deterministic business analytics. GET returns the dashboard-ready computed
 * view; POST executes validated read-only aggregate queries. No LLM is
 * involved, and no arbitrary SQL is accepted.
 */
export function createInsightsRouter(runtime: Runtime) {
  const router = Router();

  router.get('/', (req: Request, res: Response) => {
    res.json(success(req.requestId, getBusinessAnalytics(runtime.store)));
  });

  router.post('/query', (req: Request, res: Response) => {
    const parsed = requestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid analytics query', parsed.error.issues);
    }

    const datasets = runtime.store.listDatasets();
    if (datasets.length === 0) {
      throw new AppError(404, 'NO_DATASETS', 'No structured datasets are available');
    }
    const dataset = parsed.data.datasetId
      ? datasets.find((item) => item.documentId === parsed.data.datasetId)
      : datasets[0];
    if (!dataset) {
      throw new AppError(404, 'DATASET_NOT_FOUND', 'The requested dataset does not exist');
    }

    const rows = runtime.store.getDatasetRows(dataset.documentId);
    const queries = parsed.data.queries ?? [parsed.data.query as z.infer<typeof querySchema>];

    try {
      const results = queries.map((query) => executeQuery(dataset, rows, {
        ...query,
        groupBy: query.groupBy ?? null,
        filters: query.filters,
        sort: query.sort ?? null,
        limit: query.limit ?? null
      }));
      res.json(success(req.requestId, {
        dataset: {
          id: dataset.documentId,
          name: dataset.name,
          sheetName: dataset.sheetName,
          rowCount: rows.length,
          columns: dataset.columns
        },
        summary: summarizeDataset(dataset, rows),
        results
      }));
    } catch (error) {
      throw new AppError(
        400,
        'INVALID_ANALYTICS_QUERY',
        error instanceof Error ? error.message : String(error)
      );
    }
  });

  return router;
}
