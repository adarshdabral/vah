import { z } from 'zod';
import type { Config } from '../config.js';
import { completeJson, type ChatMessage } from '../llm/ollama-client.js';
import type { DocumentStore } from '../storage/database.js';
import {
  MONTH_GROUP,
  executeQuery,
  resolveColumns,
  datasetHasMetrics
} from './engine.js';
import type {
  AnalyticsQuery,
  AnalyticsQueryResult,
  DatasetRecord,
  DatasetRow,
  MetricOp
} from './types.js';

export type DatasetEntry = { dataset: DatasetRecord; rows: DatasetRow[] };

export type ExecutedAnalyticsPlan = {
  dataset: DatasetRecord;
  rows: DatasetRow[];
  queries: AnalyticsQuery[];
  results: AnalyticsQueryResult[];
  source: 'heuristic' | 'llm';
};

const BUSINESS_TERMS = /\b(revenue|profit|profits|profitability|proft\w*|sales|selling|sold|orders?|quantity|units|margin|discount|categor\w*|catog\w*|product|products|region|regions|channel|channels|customer|customers|data|dataset|spreadsheet)\b/i;
const ANALYTICS_CUES = /\b(highest|top|best|most|largest|leading|lowest|least|worst|bottom|smallest|fewest|total|sum|average|avg|mean|how many|count|breakdown|trend|trends|growth|compare|comparison|analysis|analyze|insight|insights|performance|margin|discount)\b|\bby\s+(category|product|region|channel|customer|month)\b/i;

const DIMENSIONS: Array<{ key: string; terms: RegExp; label: string }> = [
  { key: 'category', terms: /\b(categor\w*|catog\w*|segments?)\b/i, label: 'category' },
  { key: 'product', terms: /\b(product|products|items?|sku)\b/i, label: 'product' },
  { key: 'customer', terms: /\b(customers?|clients?|buyers?)\b/i, label: 'customer' },
  { key: 'region', terms: /\b(regions?|states?|zones?|territor(?:y|ies)|cities|city)\b/i, label: 'region' },
  { key: 'channel', terms: /\b(channels?|platforms?|sources?)\b/i, label: 'channel' },
  { key: 'status', terms: /\b(status(?:es)?|cancelled|canceled|returned|delivered|pending)\b/i, label: 'status' }
];

type MetricKey = 'revenue' | 'profit' | 'orders' | 'quantity' | 'discount';

/** True when a message is asking for computed business metrics and a dataset exists. */
export function isAnalyticsQuestion(message: string, entries: DatasetEntry[]): boolean {
  if (entries.length === 0) return false;
  const text = message.trim();
  if (!BUSINESS_TERMS.test(text)) return false;
  return ANALYTICS_CUES.test(text);
}

function pickDataset(entries: DatasetEntry[], message: string): DatasetEntry {
  const lower = message.toLowerCase();
  const named = entries.find((entry) => {
    const name = entry.dataset.name.toLowerCase();
    const stem = name.replace(/\.[a-z0-9]+$/, '');
    return lower.includes(name) || (stem.length > 4 && lower.includes(stem));
  });
  if (named) return named;
  return [...entries].sort((a, b) => {
    const score = (entry: DatasetEntry) =>
      (datasetHasMetrics(entry.dataset) ? 1_000_000 : 0) + entry.rows.length;
    return score(b) - score(a);
  })[0];
}

function splitClauses(message: string): string[] {
  return message
    .split(/\b(?:also|and also|and tell me|and tell|and which|and what|plus)\b|[;]/i)
    .map((clause) => clause.trim())
    .filter((clause) => clause.length > 0);
}

function metricForClause(clause: string, columns: ReturnType<typeof resolveColumns>): MetricKey[] {
  const metrics: MetricKey[] = [];
  const lower = clause.toLowerCase();
  if (/\bprofit|profitab|proft|margin\b/.test(lower)) metrics.push('profit');
  if (/\brevenue|turnover|income|sales amount\b/.test(lower)) metrics.push('revenue');
  if (/\bquantity|units|volume\b/.test(lower)) metrics.push('quantity');
  if (/\bselling|sold|orders?|popular|frequent|purchases?\b/.test(lower)) metrics.push('orders');
  if (/\bdiscount/.test(lower) && columns.discount) metrics.push('discount');
  if (metrics.length === 0) {
    if (columns.revenue) metrics.push('revenue');
    else if (columns.profit) metrics.push('profit');
    else metrics.push('orders');
  }
  return [...new Set(metrics)];
}

function dimensionForClause(clause: string, columns: ReturnType<typeof resolveColumns>): Array<{ key: string; label: string; column: string | null }> {
  const found: Array<{ key: string; label: string; column: string | null }> = [];
  const isProductCategory = /product\s+categor/i.test(clause);
  for (const dimension of DIMENSIONS) {
    if (!dimension.terms.test(clause)) continue;
    if (isProductCategory && dimension.key === 'product') continue;
    const column = (columns as Record<string, string | undefined>)[dimension.key];
    if (!column) continue;
    found.push({ key: dimension.key, label: dimension.label, column });
  }
  return found;
}

function metricSpec(
  key: MetricKey,
  columns: ReturnType<typeof resolveColumns>
): { op: MetricOp; column: string | null; alias: string; label: string } | null {
  switch (key) {
    case 'revenue':
      return columns.revenue
        ? { op: 'sum', column: columns.revenue, alias: 'revenue', label: 'revenue' }
        : null;
    case 'profit':
      return columns.profit
        ? { op: 'sum', column: columns.profit, alias: 'profit', label: 'profit' }
        : null;
    case 'quantity':
      return columns.quantity
        ? { op: 'sum', column: columns.quantity, alias: 'quantity', label: 'units sold' }
        : columns.orders
          ? { op: 'count_distinct', column: columns.orders, alias: 'orders', label: 'orders' }
          : { op: 'count', column: null, alias: 'rows', label: 'rows' };
    case 'discount':
      return columns.discount
        ? { op: 'avg', column: columns.discount, alias: 'discount', label: 'average discount' }
        : null;
    case 'orders':
    default:
      return columns.orders
        ? { op: 'count_distinct', column: columns.orders, alias: 'orders', label: 'orders' }
        : { op: 'count', column: null, alias: 'rows', label: 'rows' };
  }
}

function contextMetrics(
  primaryAlias: string,
  columns: ReturnType<typeof resolveColumns>
): Array<{ op: MetricOp; column: string | null; alias: string }> {
  const metrics: Array<{ op: MetricOp; column: string | null; alias: string }> = [];
  const add = (alias: string, op: MetricOp, column: string | null) => {
    if (alias !== primaryAlias && !metrics.some((metric) => metric.alias === alias)) {
      metrics.push({ op, column, alias });
    }
  };
  if (columns.revenue) add('revenue', 'sum', columns.revenue);
  if (columns.profit) add('profit', 'sum', columns.profit);
  if (columns.orders) add('orders', 'count_distinct', columns.orders);
  return metrics;
}

function buildHeuristicQueries(
  message: string,
  columns: ReturnType<typeof resolveColumns>
): AnalyticsQuery[] {
  const queries: AnalyticsQuery[] = [];
  const lower = message.toLowerCase();
  const ascending = /\b(lowest|least|worst|bottom|smallest|fewest)\b/.test(lower) &&
    !/\b(highest|top|best|most|largest|leading)\b/.test(lower);

  // Trend intent is handled as a monthly series rather than a single ranking.
  if (/\b(trend|trends|over time|monthly|by month|month over month|growth over)\b/.test(lower)) {
    const metrics = contextMetrics('revenue', columns);
    const primary = columns.revenue
      ? { op: 'sum' as MetricOp, column: columns.revenue, alias: 'revenue' }
      : columns.profit
        ? { op: 'sum' as MetricOp, column: columns.profit, alias: 'profit' }
        : { op: 'count' as MetricOp, column: null, alias: 'rows' };
    return [{
      label: 'Monthly trend',
      groupBy: MONTH_GROUP,
      metrics: [primary, ...metrics],
      sort: { key: 'period', direction: 'asc' },
      limit: 24
    }];
  }

  for (const clause of splitClauses(message)) {
    const dimensions = dimensionForClause(clause, columns);
    const metricKeys = metricForClause(clause, columns);
    if (dimensions.length === 0) continue;
    for (const dimension of dimensions) {
      for (const key of metricKeys) {
        const spec = metricSpec(key, columns);
        if (!spec) continue;
        const query: AnalyticsQuery = {
          label: `${spec.label} by ${dimension.label}`,
          groupBy: dimension.column,
          metrics: [
            { op: spec.op, column: spec.column, alias: spec.alias },
            ...contextMetrics(spec.alias, columns)
          ],
          sort: { key: spec.alias, direction: ascending ? 'asc' : 'desc' },
          limit: 10
        };
        const signature = `${query.groupBy}:${spec.alias}:${ascending ? 'asc' : 'desc'}`;
        if (!queries.some((existing) => `${existing.groupBy}:${existing.metrics[0]?.alias}:${existing.sort?.direction}` === signature)) {
          queries.push(query);
        }
      }
    }
    if (queries.length >= 6) break;
  }

  if (queries.length === 0) {
    // Overall totals (no grouping) when the question has no recognised dimension.
    const metricKeys = metricForClause(message, columns);
    const primaryKey = metricKeys[0] ?? 'revenue';
    const spec = metricSpec(primaryKey, columns);
    if (spec) {
      const single = /\b(average|avg|mean)\b/.test(lower) && spec.op === 'sum'
        ? { ...spec, op: 'avg' as MetricOp, alias: `average_${spec.alias}`, label: `average ${spec.label}` }
        : spec;
      queries.push({
        label: `${single.label} in total`,
        groupBy: null,
        metrics: [
          { op: single.op, column: single.column, alias: single.alias },
          ...queryContextTotals(single.alias, columns)
        ],
        sort: null,
        limit: 1
      });
    }
  }

  return queries.slice(0, 6);
}

function queryContextTotals(
  primaryAlias: string,
  columns: ReturnType<typeof resolveColumns>
): Array<{ op: MetricOp; column: string | null; alias: string }> {
  const metrics: Array<{ op: MetricOp; column: string | null; alias: string }> = [];
  const add = (alias: string, op: MetricOp, column: string | null) => {
    if (alias !== primaryAlias && !metrics.some((metric) => metric.alias === alias)) {
      metrics.push({ op, column, alias });
    }
  };
  if (columns.revenue) add('revenue', 'sum', columns.revenue);
  if (columns.profit) add('profit', 'sum', columns.profit);
  if (columns.orders) add('orders', 'count_distinct', columns.orders);
  else add('rows', 'count', null);
  return metrics;
}

const llmMetricSchema = z.object({
  op: z.enum(['sum', 'avg', 'min', 'max', 'count', 'count_distinct']),
  column: z.string().nullable().optional(),
  alias: z.string().min(1).max(40)
});

const llmQuerySchema = z.object({
  label: z.string().min(1).max(120),
  groupBy: z.string().nullable().optional(),
  metrics: z.array(llmMetricSchema).min(1).max(5),
  filters: z.array(z.object({
    column: z.string(),
    op: z.enum(['=', '!=', '>', '>=', '<', '<=', 'contains']),
    value: z.union([z.string(), z.number()])
  })).max(5).optional(),
  sort: z.object({
    key: z.string(),
    direction: z.enum(['asc', 'desc'])
  }).nullable().optional(),
  limit: z.number().int().min(1).max(50).nullable().optional()
});

const llmPlanSchema = z.object({
  queries: z.array(llmQuerySchema).min(1).max(5)
});

async function llmPlan(
  message: string,
  entry: DatasetEntry,
  config: Config,
  fetchImpl: typeof fetch
): Promise<AnalyticsQuery[] | null> {
  const sample = entry.rows.slice(0, 3);
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: [
        'You translate business questions into a read-only JSON analytics plan.',
        'Never compute numbers. Only choose columns and aggregations.',
        'Allowed ops: sum, avg, min, max, count, count_distinct.',
        `Use groupBy "${MONTH_GROUP}" for monthly time series.`,
        'Return JSON only, matching: {"queries":[{"label":string,"groupBy":string|null,"metrics":[{"op":string,"column":string|null,"alias":string}],"filters":[{"column":string,"op":string,"value":string|number}],"sort":{"key":string,"direction":"asc"|"desc"}|null,"limit":number|null}]}',
        'Use only the exact column names provided.',
        'If the question cannot be answered with these columns, return {"queries":[]}.'
      ].join('\n')
    },
    {
      role: 'user',
      content: [
        `Dataset: ${entry.dataset.name} (sheet ${entry.dataset.sheetName}, ${entry.rows.length} rows)`,
        `Columns: ${entry.dataset.columns.map((column) => `${column.name} (${column.type})`).join(', ')}`,
        `Sample rows: ${JSON.stringify(sample)}`,
        `Question: ${message}`
      ].join('\n')
    }
  ];

  try {
    const plan = await completeJson(config, llmPlanSchema, messages, fetchImpl);
    const queries = plan.queries.map((query) => ({
      label: query.label,
      groupBy: query.groupBy ?? null,
      metrics: query.metrics.map((metric) => ({
        op: metric.op,
        column: metric.column ?? null,
        alias: metric.alias
      })),
      filters: query.filters,
      sort: query.sort ?? null,
      limit: query.limit ?? null
    }));
    // Strict validation: every query must execute against the real schema.
    queries.forEach((query) => executeQuery(entry.dataset, entry.rows, query));
    return queries;
  } catch {
    return null;
  }
}

/**
 * Plans and executes an analytics question. The deterministic heuristic is
 * preferred so routine rankings behave predictably; the LLM planner is only
 * consulted when the heuristic cannot map the question, and its proposals are
 * validated by executing them against the dataset before use.
 */
export async function planAnalyticsQuestion(
  message: string,
  store: DocumentStore,
  config: Config,
  fetchImpl: typeof fetch = fetch
): Promise<ExecutedAnalyticsPlan | null> {
  const entries: DatasetEntry[] = store.listDatasets()
    .map((dataset) => ({ dataset, rows: store.getDatasetRows(dataset.documentId) }))
    .filter((entry) => entry.rows.length > 0);
  if (entries.length === 0) return null;
  if (!isAnalyticsQuestion(message, entries)) return null;

  const entry = pickDataset(entries, message);
  const columns = resolveColumns(entry.dataset);

  let queries = buildHeuristicQueries(message, columns);
  let source: 'heuristic' | 'llm' = 'heuristic';
  if (queries.length === 0) {
    const planned = await llmPlan(message, entry, config, fetchImpl);
    if (planned && planned.length > 0) {
      queries = planned;
      source = 'llm';
    }
  }
  if (queries.length === 0) return null;

  try {
    const results = queries.map((query) => executeQuery(entry.dataset, entry.rows, query));
    return { dataset: entry.dataset, rows: entry.rows, queries, results, source };
  } catch {
    // A heuristic bug or an incompatible schema must fall back to RAG rather than
    // surfacing a wrong number.
    if (source === 'heuristic') {
      const planned = await llmPlan(message, entry, config, fetchImpl);
      if (planned && planned.length > 0) {
        try {
          const results = planned.map((query) => executeQuery(entry.dataset, entry.rows, query));
          return { dataset: entry.dataset, rows: entry.rows, queries: planned, results, source: 'llm' };
        } catch {
          return null;
        }
      }
    }
    return null;
  }
}
