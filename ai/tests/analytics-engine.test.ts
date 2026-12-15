import request from 'supertest';
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
  buildInsights,
  buildTrends,
  executeQuery,
  getBusinessAnalytics,
  resolveColumns,
  summarizeDataset
} from '../src/analytics/engine.js';
import { isAnalyticsQuestion, planAnalyticsQuestion } from '../src/analytics/planner.js';
import { createApp } from '../src/app.js';
import { tabularFromBuffer } from '../src/parsing/tabular.js';
import type { DatasetRecord, DatasetRow } from '../src/analytics/types.js';
import { makeConfig, makeRuntime } from './helpers.js';

const TIMESTAMP = '2026-12-11T00:00:00.000Z';

const columns: DatasetRecord['columns'] = [
  { name: 'Order ID', type: 'string' },
  { name: 'Order Date', type: 'date' },
  { name: 'Customer ID', type: 'string' },
  { name: 'Product Name', type: 'string' },
  { name: 'Category', type: 'string' },
  { name: 'Quantity', type: 'number' },
  { name: 'Revenue', type: 'number' },
  { name: 'Discount', type: 'number' },
  { name: 'Region', type: 'string' },
  { name: 'Profit', type: 'number' }
];

const rows: DatasetRow[] = [
  { 'Order ID': 'O1', 'Order Date': '2026-01-05', 'Customer ID': 'C1', 'Product Name': 'Watch', Category: 'Electronics', Quantity: 1, Revenue: 1000, Discount: 0, Region: 'North', Profit: 400 },
  { 'Order ID': 'O2', 'Order Date': '2026-01-12', 'Customer ID': 'C2', 'Product Name': 'Watch', Category: 'Electronics', Quantity: 2, Revenue: 2000, Discount: 0, Region: 'South', Profit: 800 },
  { 'Order ID': 'O3', 'Order Date': '2026-02-03', 'Customer ID': 'C1', 'Product Name': 'Shirt', Category: 'Fashion', Quantity: 3, Revenue: 600, Discount: 0.1, Region: 'North', Profit: 60 },
  { 'Order ID': 'O4', 'Order Date': '2026-02-14', 'Customer ID': 'C3', 'Product Name': 'Serum', Category: 'Beauty', Quantity: 1, Revenue: 900, Discount: 0, Region: 'West', Profit: 90 },
  { 'Order ID': 'O5', 'Order Date': '2026-03-02', 'Customer ID': 'C2', 'Product Name': 'Shirt', Category: 'Fashion', Quantity: 1, Revenue: 200, Discount: 0.2, Region: 'South', Profit: -20 }
];

const dataset: DatasetRecord = {
  documentId: 'doc-orders',
  name: 'orders.xlsx',
  fileType: 'xlsx',
  sheetName: 'Orders',
  rowCount: rows.length,
  columns,
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP
};

function fileDocument(id: string, name: string) {
  return {
    id,
    relativePath: name,
    name,
    fileType: 'xlsx',
    sourceType: 'file' as const,
    checksum: id,
    size: 100,
    status: 'indexed' as const,
    chunkCount: 0,
    error: null,
    discoveredAt: TIMESTAMP,
    indexedAt: TIMESTAMP,
    updatedAt: TIMESTAMP
  };
}

function storeWithDataset() {
  const runtime = makeRuntime(makeConfig());
  runtime.store.saveDocument(fileDocument(dataset.documentId, dataset.name));
  runtime.store.saveDataset(dataset);
  runtime.store.replaceDatasetRows(dataset.documentId, rows);
  return runtime;
}

describe('structured dataset parsing', () => {
  it('reads typed rows from the first non-empty sheet', () => {
    const sheet = XLSX.utils.aoa_to_sheet([
      ['Order ID', 'Revenue', 'Profit', 'Order Date'],
      ['O1', 100, 25, '2026-01-02'],
      ['O2', 50, -5, '2026-02-03']
    ]);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, 'Orders');
    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const parsed = tabularFromBuffer(buffer);
    expect(parsed?.sheetName).toBe('Orders');
    expect(parsed?.columns.find((column) => column.name === 'Revenue')?.type).toBe('number');
    expect(parsed?.columns.find((column) => column.name === 'Order Date')?.type).toBe('date');
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.rows[0].Revenue).toBe(100);
  });
});

describe('deterministic analytics engine', () => {
  it('resolves business columns from header synonyms', () => {
    const resolved = resolveColumns(dataset);
    expect(resolved.revenue).toBe('Revenue');
    expect(resolved.profit).toBe('Profit');
    expect(resolved.product).toBe('Product Name');
    expect(resolved.category).toBe('Category');
    expect(resolved.date).toBe('Order Date');
  });

  it('computes summary KPIs', () => {
    const summary = summarizeDataset(dataset, rows);
    expect(summary.revenue).toBe(4700);
    expect(summary.profit).toBe(1330);
    expect(summary.orders).toBe(5);
    expect(summary.averageOrderValue).toBe(940);
    expect(summary.products).toBe(3);
    expect(summary.customers).toBe(3);
    expect(summary.categories).toBe(3);
  });

  it('groups and ranks with validated aggregations', () => {
    const result = executeQuery(dataset, rows, {
      label: 'Revenue by category',
      groupBy: 'Category',
      metrics: [
        { op: 'sum', column: 'Revenue', alias: 'revenue' },
        { op: 'sum', column: 'Profit', alias: 'profit' },
        { op: 'count_distinct', column: 'Order ID', alias: 'orders' }
      ],
      sort: { key: 'revenue', direction: 'desc' },
      limit: 2
    });
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0].Category).toBe('Electronics');
    expect(result.rows[0].revenue).toBe(3000);
    expect(result.rows[0].orders).toBe(2);
    expect(result.limited).toBe(true);
    expect(result.matchedRows).toBe(5);
  });

  it('rejects unknown columns and non-numeric aggregations', () => {
    expect(() => executeQuery(dataset, rows, {
      label: 'Bad',
      groupBy: 'Nope',
      metrics: [{ op: 'sum', column: 'Revenue', alias: 'revenue' }]
    })).toThrow(/Unknown group-by/);
    expect(() => executeQuery(dataset, rows, {
      label: 'Bad',
      groupBy: null,
      metrics: [{ op: 'sum', column: 'Category', alias: 'total' }]
    })).toThrow(/numeric column/);
  });

  it('builds a monthly trend and verified insights', () => {
    const trends = buildTrends(dataset, rows);
    expect(trends.map((point) => point.period)).toEqual(['2026-01', '2026-02', '2026-03']);
    expect(trends[0].revenue).toBe(3000);

    const summary = summarizeDataset(dataset, rows);
    const topCategories = executeQuery(dataset, rows, {
      label: 'Revenue by category',
      groupBy: 'Category',
      metrics: [
        { op: 'sum', column: 'Revenue', alias: 'revenue' },
        { op: 'sum', column: 'Profit', alias: 'profit' }
      ],
      sort: { key: 'revenue', direction: 'desc' },
      limit: 10
    });
    const topProducts = executeQuery(dataset, rows, {
      label: 'Revenue by product',
      groupBy: 'Product Name',
      metrics: [
        { op: 'sum', column: 'Revenue', alias: 'revenue' },
        { op: 'sum', column: 'Profit', alias: 'profit' }
      ],
      sort: { key: 'revenue', direction: 'desc' },
      limit: 10
    });
    const insights = buildInsights(dataset, rows, summary, topCategories, topProducts, trends);
    expect(insights.some((insight) => insight.title.includes('Electronics') && insight.kind === 'leader')).toBe(true);
    expect(insights.some((insight) => insight.kind === 'margin')).toBe(true);
    expect(insights.every((insight) => insight.verified)).toBe(true);
  });
});

describe('analytics planner', () => {
  it('detects analytical questions without hijacking ordinary document questions', () => {
    const runtime = storeWithDataset();
    const entries = [{ dataset, rows }];
    expect(isAnalyticsQuestion('Which is the highest selling category?', entries)).toBe(true);
    expect(isAnalyticsQuestion('what is the total revenue', entries)).toBe(true);
    expect(isAnalyticsQuestion('tell me the product name', entries)).toBe(false);
    expect(isAnalyticsQuestion('list the product names', entries)).toBe(false);
    expect(runtime.store.listDatasets()).toHaveLength(1);
  });

  it('plans a multi-part ranking question into deterministic queries', async () => {
    const runtime = storeWithDataset();
    const plan = await planAnalyticsQuestion(
      'Which is the highest selling category also tell most profitable category. Also tell me the highest selling product and most profitable product of them',
      runtime.store,
      makeConfig(),
      (() => { throw new Error('LLM should not be called for a heuristic plan'); }) as unknown as typeof fetch
    );
    expect(plan).not.toBeNull();
    expect(plan?.source).toBe('heuristic');
    const signatures = plan?.queries.map((query) => `${query.groupBy}:${query.metrics[0].alias}`) ?? [];
    expect(signatures).toContain('Category:orders');
    expect(signatures).toContain('Category:profit');
    expect(signatures).toContain('Product Name:orders');
    expect(signatures).toContain('Product Name:profit');
    expect(plan?.results[0].rows.length).toBeGreaterThan(0);
  });
});

describe('insights API', () => {
  it('returns computed analytics and executes validated read-only queries', async () => {
    const runtime = storeWithDataset();
    const app = createApp({ config: runtime.config, runtime });

    const getResponse = await request(app)
      .get('/ai/insights')
      .set('Authorization', 'Bearer test-token');
    expect(getResponse.status).toBe(200);
    expect(getResponse.body.data.summary.revenue).toBe(4700);
    expect(getResponse.body.data.topCategories.rows[0].Category).toBe('Electronics');

    const postResponse = await request(app)
      .post('/ai/insights/query')
      .set('Authorization', 'Bearer test-token')
      .send({
        query: {
          label: 'Profit by category',
          groupBy: 'Category',
          metrics: [{ op: 'sum', column: 'Profit', alias: 'profit' }],
          sort: { key: 'profit', direction: 'desc' },
          limit: 3
        }
      });
    expect(postResponse.status).toBe(200);
    expect(postResponse.body.data.results[0].rows[0].Category).toBe('Electronics');
    expect(postResponse.body.data.results[0].rows[0].profit).toBe(1200);
  });

  it('rejects invalid analytics queries', async () => {
    const runtime = storeWithDataset();
    const app = createApp({ config: runtime.config, runtime });
    const response = await request(app)
      .post('/ai/insights/query')
      .set('Authorization', 'Bearer test-token')
      .send({
        query: {
          label: 'Unsafe',
          groupBy: 'Category',
          metrics: [{ op: 'sum', column: 'Unknown Column', alias: 'x' }]
        }
      });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_ANALYTICS_QUERY');
  });

  it('computes the full dashboard view from persisted rows', () => {
    const runtime = storeWithDataset();
    const analytics = getBusinessAnalytics(runtime.store);
    expect(analytics.summary?.revenue).toBe(4700);
    expect(analytics.topProducts?.rows[0]['Product Name']).toBe('Watch');
    expect(analytics.suggestedFocus.every((item) => item.verified === false)).toBe(true);
  });
});
