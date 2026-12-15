import type { DocumentStore } from '../storage/database.js';
import type {
  AnalyticsFilter,
  AnalyticsMetric,
  AnalyticsQuery,
  AnalyticsQueryResult,
  AnalyticsRow,
  AnalyticsSummary,
  BusinessAnalytics,
  DatasetCell,
  DatasetColumn,
  DatasetRecord,
  DatasetRow,
  MetricOp,
  SuggestedFocus,
  TrendPoint,
  VerifiedInsight
} from './types.js';

const MAX_ROWS_PER_QUERY = 500;
const MAX_TREND_POINTS = 24;

/** Sentinel group-by value that buckets rows by calendar month. */
export const MONTH_GROUP = '__month__';

/**
 * Deterministic analytics engine. Every number returned here is computed from
 * persisted dataset rows using fixed arithmetic; the LLM never produces or
 * alters a metric. Queries are validated against the dataset schema before any
 * row is read.
 */

const COLUMN_HINTS: Record<string, string[]> = {
  revenue: ['revenue', 'total revenue', 'sales', 'total sales', 'sales revenue', 'sales amount', 'gross revenue', 'gross sales', 'amount', 'total amount', 'net sales', 'turnover'],
  profit: ['profit', 'total profit', 'net profit', 'gross profit', 'profit amount', 'profit value', 'earnings', 'net earnings'],
  orders: ['order id', 'orderid', 'order number', 'order no', 'order', 'invoice id', 'invoice', 'invoice number', 'transaction id'],
  quantity: ['quantity', 'qty', 'units', 'unit count', 'units sold', 'order quantity', 'volume'],
  unitPrice: ['unit price', 'price', 'selling price', 'sale price', 'rate', 'unit rate'],
  cost: ['cost', 'total cost', 'unit cost', 'cogs', 'cost of goods', 'cost of goods sold'],
  discount: ['discount', 'discount amount', 'discount percent', 'discount %', 'discount rate'],
  product: ['product name', 'product', 'item name', 'item', 'product title', 'sku name'],
  productId: ['product id', 'productid', 'sku', 'item id', 'product code'],
  customer: ['customer name', 'customer', 'client name', 'client', 'buyer', 'customer id', 'customerid'],
  category: ['category', 'product category', 'item category', 'segment', 'department', 'type'],
  region: ['region', 'state', 'zone', 'territory', 'city', 'country', 'location'],
  channel: ['channel', 'sales channel', 'source', 'platform', 'medium'],
  status: ['status', 'order status', 'fulfilment status', 'fulfillment status'],
  date: ['order date', 'date', 'purchase date', 'created at', 'created date', 'transaction date', 'invoice date', 'timestamp', 'order_date']
};

export type ResolvedColumns = Partial<Record<keyof typeof COLUMN_HINTS, string>>;

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function round(value: number, places = 2): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

function toNumber(value: DatasetCell | undefined): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return null;
  const text = value.trim().replace(/,/g, '').replace(/%$/, '');
  if (!text) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

function isBlank(value: DatasetCell | undefined): boolean {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
}

function columnByName(dataset: DatasetRecord, name: string): DatasetColumn | undefined {
  return dataset.columns.find((column) => column.name === name);
}

/** Chooses the most likely business column for a hint key using header synonyms. */
export function resolveColumns(dataset: DatasetRecord): ResolvedColumns {
  const normalizedHeaders = dataset.columns.map((column) => ({ column, key: normalize(column.name) }));
  const resolved: ResolvedColumns = {};
  const used = new Set<string>();

  for (const [key, hints] of Object.entries(COLUMN_HINTS)) {
    const exact = hints
      .map((hint) => {
        const target = normalize(hint);
        return normalizedHeaders.find((header) => header.key === target && !used.has(header.column.name));
      })
      .find(Boolean);
    const partial = exact ?? hints
      .map((hint) => {
        const target = normalize(hint);
        return normalizedHeaders.find(
          (header) => header.key.includes(target) && !used.has(header.column.name)
        );
      })
      .find(Boolean);
    if (partial) {
      resolved[key as keyof ResolvedColumns] = partial.column.name;
      used.add(partial.column.name);
    }
  }

  return resolved;
}

export function datasetHasMetrics(dataset: DatasetRecord): boolean {
  const resolved = resolveColumns(dataset);
  return Boolean(resolved.revenue || resolved.profit);
}

function assertMetricSupported(dataset: DatasetRecord, metric: AnalyticsMetric): void {
  if (!metric.alias || !metric.alias.trim()) {
    throw new Error('Each metric needs a non-empty alias');
  }
  const needsColumn = metric.op !== 'count' || Boolean(metric.column);
  if (needsColumn && !metric.column) {
    throw new Error(`Metric "${metric.alias}" (${metric.op}) requires a column`);
  }
  if (!metric.column) return;
  const column = columnByName(dataset, metric.column);
  if (!column) throw new Error(`Unknown metric column: ${metric.column}`);
  if (['sum', 'avg', 'min', 'max'].includes(metric.op) && column.type !== 'number') {
    throw new Error(`Metric "${metric.alias}" requires a numeric column, but "${column.name}" is ${column.type}`);
  }
}

function applyFilter(row: DatasetRow, filter: AnalyticsFilter): boolean {
  const value = row[filter.column];
  if (filter.op === 'contains') {
    return String(value ?? '').toLowerCase().includes(String(filter.value).toLowerCase());
  }
  const columnNumber = toNumber(value);
  const filterNumber = toNumber(filter.value as DatasetCell);
  const numericCompare = columnNumber !== null && filterNumber !== null;
  switch (filter.op) {
    case '=':
      return numericCompare ? columnNumber === filterNumber : String(value ?? '').toLowerCase() === String(filter.value).toLowerCase();
    case '!=':
      return numericCompare ? columnNumber !== filterNumber : String(value ?? '').toLowerCase() !== String(filter.value).toLowerCase();
    case '>':
      return numericCompare && columnNumber > filterNumber;
    case '>=':
      return numericCompare && columnNumber >= filterNumber;
    case '<':
      return numericCompare && columnNumber < filterNumber;
    case '<=':
      return numericCompare && columnNumber <= filterNumber;
    default:
      return false;
  }
}

function aggregate(rows: DatasetRow[], metric: AnalyticsMetric): number | null {
  const column = metric.column ?? null;
  if (metric.op === 'count') {
    return column ? rows.filter((row) => !isBlank(row[column])).length : rows.length;
  }
  if (!column) return null;
  if (metric.op === 'count_distinct') {
    return new Set(rows.map((row) => row[column]).filter((value) => !isBlank(value)).map((value) => String(value))).size;
  }
  const values = rows.map((row) => toNumber(row[column])).filter((value): value is number => value !== null);
  if (values.length === 0) return metric.op === 'sum' ? 0 : null;
  switch (metric.op) {
    case 'sum':
      return round(values.reduce((total, value) => total + value, 0));
    case 'avg':
      return round(values.reduce((total, value) => total + value, 0) / values.length);
    case 'min':
      return round(Math.min(...values));
    case 'max':
      return round(Math.max(...values));
    default:
      return null;
  }
}

function sortRows(rows: AnalyticsRow[], key: string, direction: 'asc' | 'desc'): void {
  rows.sort((left, right) => {
    const a = left[key];
    const b = right[key];
    if (a === b) return 0;
    if (a === null || a === undefined) return 1;
    if (b === null || b === undefined) return -1;
    if (typeof a === 'number' && typeof b === 'number') {
      return direction === 'asc' ? a - b : b - a;
    }
    return direction === 'asc'
      ? String(a).localeCompare(String(b))
      : String(b).localeCompare(String(a));
  });
}

/** Validates and executes a single aggregate query against in-memory dataset rows. */
export function executeQuery(
  dataset: DatasetRecord,
  rows: DatasetRow[],
  query: AnalyticsQuery
): AnalyticsQueryResult {
  if (!query.label || !query.label.trim()) throw new Error('Each query needs a label');
  if (!Array.isArray(query.metrics) || query.metrics.length === 0) {
    throw new Error(`Query "${query.label}" needs at least one metric`);
  }
  query.metrics.forEach((metric) => assertMetricSupported(dataset, metric));

  const monthly = query.groupBy === MONTH_GROUP;
  let groupColumn = query.groupBy ?? null;
  if (monthly) {
    const columns = resolveColumns(dataset);
    groupColumn = columns.date
      ?? dataset.columns.find((column) => column.type === 'date')?.name
      ?? null;
    if (!groupColumn) throw new Error('Monthly grouping needs a date column');
  } else if (groupColumn && !columnByName(dataset, groupColumn)) {
    throw new Error(`Unknown group-by column: ${groupColumn}`);
  }

  const filters = query.filters ?? [];
  for (const filter of filters) {
    if (!columnByName(dataset, filter.column)) {
      throw new Error(`Unknown filter column: ${filter.column}`);
    }
  }

  const filtered = filters.length === 0
    ? rows
    : rows.filter((row) => filters.every((filter) => applyFilter(row, filter)));

  const aliases = query.metrics.map((metric) => metric.alias);
  if (new Set(aliases).size !== aliases.length) {
    throw new Error(`Query "${query.label}" has duplicate metric aliases`);
  }
  if (groupColumn && aliases.includes(groupColumn)) {
    throw new Error(`Query "${query.label}" uses the group-by name as a metric alias`);
  }

  const groupOutput = monthly ? 'period' : groupColumn;
  let resultRows: AnalyticsRow[];
  if (groupColumn) {
    const groups = new Map<string, DatasetRow[]>();
    for (const row of filtered) {
      const raw = row[groupColumn];
      const key = monthly
        ? (typeof raw === 'string' && /^\d{4}-\d{2}/.test(raw) ? raw.slice(0, 7) : 'Unknown')
        : isBlank(raw) ? 'Unknown' : String(raw);
      if (monthly && key === 'Unknown') continue;
      const bucket = groups.get(key);
      if (bucket) bucket.push(row);
      else groups.set(key, [row]);
    }
    resultRows = [...groups.entries()].map(([key, groupRows]) => {
      const row: AnalyticsRow = { [groupOutput as string]: key };
      for (const metric of query.metrics) {
        row[metric.alias] = aggregate(groupRows, metric);
      }
      return row;
    });
  } else {
    const row: AnalyticsRow = {};
    for (const metric of query.metrics) {
      row[metric.alias] = aggregate(filtered, metric);
    }
    resultRows = [row];
  }

  const outputColumns = [
    ...(groupOutput ? [groupOutput] : []),
    ...aliases
  ];

  const sort = query.sort ?? null;
  if (sort) {
    if (!outputColumns.includes(sort.key)) {
      throw new Error(`Sort key "${sort.key}" is not part of the query output`);
    }
    sortRows(resultRows, sort.key, sort.direction);
  } else if (query.metrics[0]) {
    sortRows(resultRows, query.metrics[0].alias, 'desc');
  }

  const requested = query.limit === null || query.limit === undefined
    ? null
    : Math.max(1, Math.min(MAX_ROWS_PER_QUERY, Math.round(query.limit)));
  const limited = requested !== null && resultRows.length > requested;
  if (limited && requested !== null) resultRows = resultRows.slice(0, requested);

  return {
    label: query.label,
    groupBy: groupOutput,
    columns: outputColumns,
    rows: resultRows,
    matchedRows: filtered.length,
    limited
  };
}

function distinctCount(rows: DatasetRow[], column: string | undefined): number | null {
  if (!column) return null;
  return new Set(
    rows.map((row) => row[column]).filter((value) => !isBlank(value)).map((value) => String(value))
  ).size;
}

function sumColumn(rows: DatasetRow[], column: string | undefined): number | null {
  if (!column) return null;
  const values = rows.map((row) => toNumber(row[column])).filter((value): value is number => value !== null);
  return values.length === 0 ? null : round(values.reduce((total, value) => total + value, 0));
}

function dateRange(rows: DatasetRow[], column: string | undefined): { from: string; to: string } | null {
  if (!column) return null;
  const dates = rows
    .map((row) => row[column])
    .filter((value): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value))
    .map((value) => value.slice(0, 10))
    .sort();
  if (dates.length === 0) return null;
  return { from: dates[0], to: dates[dates.length - 1] };
}

/** Computes the headline KPIs for one dataset. */
export function summarizeDataset(dataset: DatasetRecord, rows: DatasetRow[]): AnalyticsSummary {
  const columns = resolveColumns(dataset);
  const revenue = sumColumn(rows, columns.revenue);
  const profit = sumColumn(rows, columns.profit);
  const orders = columns.orders ? distinctCount(rows, columns.orders) : rows.length;
  const averageOrderValue = revenue !== null && orders ? round(revenue / orders) : null;
  const marginPercent = revenue !== null && revenue !== 0 && profit !== null
    ? round((profit / revenue) * 100)
    : null;

  const dateColumn = columns.date
    ? columns.date
    : dataset.columns.find((column) => column.type === 'date')?.name;
  const range = dateRange(rows, dateColumn);

  return {
    datasetId: dataset.documentId,
    datasetName: dataset.name,
    rowCount: rows.length,
    columns: dataset.columns,
    revenue,
    profit,
    orders,
    averageOrderValue,
    marginPercent,
    products: distinctCount(rows, columns.product ?? columns.productId),
    customers: distinctCount(rows, columns.customer),
    categories: distinctCount(rows, columns.category),
    dateRange: range
  };
}

/** Monthly revenue/profit/orders trend, oldest first. */
export function buildTrends(dataset: DatasetRecord, rows: DatasetRow[]): TrendPoint[] {
  const columns = resolveColumns(dataset);
  const dateColumn = columns.date
    ? columns.date
    : dataset.columns.find((column) => column.type === 'date')?.name;
  if (!dateColumn) return [];

  const buckets = new Map<string, { revenue: number; profit: number; orders: number }>();
  for (const row of rows) {
    const raw = row[dateColumn];
    const text = typeof raw === 'string' ? raw : '';
    if (!/^\d{4}-\d{2}/.test(text)) continue;
    const period = text.slice(0, 7);
    const bucket = buckets.get(period) ?? { revenue: 0, profit: 0, orders: 0 };
    bucket.revenue += toNumber(row[columns.revenue ?? '']) ?? 0;
    bucket.profit += toNumber(row[columns.profit ?? '']) ?? 0;
    bucket.orders += 1;
    buckets.set(period, bucket);
  }

  return [...buckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-MAX_TREND_POINTS)
    .map(([period, bucket]) => ({
      period,
      revenue: round(bucket.revenue),
      profit: round(bucket.profit),
      orders: bucket.orders
    }));
}

function leader(
  id: string,
  kind: VerifiedInsight['kind'],
  title: string,
  detail: string,
  dataset: DatasetRecord,
  metric: string,
  value: number | string,
  unit: VerifiedInsight['unit'],
  severity: VerifiedInsight['severity'] = 'neutral'
): VerifiedInsight {
  return {
    id,
    kind,
    severity,
    title,
    detail,
    datasetId: dataset.documentId,
    datasetName: dataset.name,
    metric,
    value,
    unit,
    verified: true
  };
}

function topBreakdown(
  dataset: DatasetRecord,
  rows: DatasetRow[],
  groupColumn: string,
  label: string
): AnalyticsQueryResult | null {
  const columns = resolveColumns(dataset);
  const metrics: AnalyticsMetric[] = [];
  if (columns.revenue) metrics.push({ op: 'sum', column: columns.revenue, alias: 'revenue' });
  if (columns.profit) metrics.push({ op: 'sum', column: columns.profit, alias: 'profit' });
  if (columns.orders) metrics.push({ op: 'count_distinct', column: columns.orders, alias: 'orders' });
  if (metrics.length === 0) metrics.push({ op: 'count', column: null, alias: 'rows' });

  return executeQuery(dataset, rows, {
    label,
    groupBy: groupColumn,
    metrics,
    sort: { key: metrics[0].alias, direction: 'desc' },
    limit: 10
  });
}

function numericRowValue(result: AnalyticsQueryResult, index: number, key: string): number | null {
  const value = result.rows[index]?.[key];
  return typeof value === 'number' ? value : null;
}

function stringRowValue(result: AnalyticsQueryResult, index: number, key: string): string {
  const value = result.rows[index]?.[key];
  return value === null || value === undefined ? '' : String(value);
}

/** Derives deterministic, traceable findings from the computed aggregates. */
export function buildInsights(
  dataset: DatasetRecord,
  rows: DatasetRow[],
  summary: AnalyticsSummary,
  topCategories: AnalyticsQueryResult | null,
  topProducts: AnalyticsQueryResult | null,
  trends: TrendPoint[]
): VerifiedInsight[] {
  const insights: VerifiedInsight[] = [];
  const columns = resolveColumns(dataset);
  const hasRevenue = Boolean(columns.revenue);
  const hasProfit = Boolean(columns.profit);

  if (topCategories && topCategories.rows.length > 0) {
    const top = stringRowValue(topCategories, 0, topCategories.groupBy ?? '');
    const topRevenue = numericRowValue(topCategories, 0, 'revenue');
    if (top && topRevenue !== null) {
      const topOrders = numericRowValue(topCategories, 0, 'orders');
      const orderClause = topOrders === null
        ? ''
        : ` across ${topOrders.toLocaleString('en-US')} order${topOrders === 1 ? '' : 's'}`;
      insights.push(leader(
        'category-selling-leader',
        'leader',
        `${top} is the highest-revenue category`,
        `${top} generated ${topRevenue.toLocaleString('en-US')} in revenue${orderClause}.`,
        dataset,
        'revenue',
        topRevenue,
        'currency',
        'positive'
      ));
      if (summary.revenue && summary.revenue > 0) {
        const share = round((topRevenue / summary.revenue) * 100);
        if (share >= 40) {
          insights.push(leader(
            'category-concentration',
            'concentration',
            `${top} drives ${share}% of revenue`,
            `Revenue is concentrated in ${top} (${share}% of total). A decline in this category would materially affect overall sales.`,
            dataset,
            'revenue_share',
            share,
            'percent',
            share >= 55 ? 'warning' : 'neutral'
          ));
        }
      }
    }

    const byProfit = [...topCategories.rows]
      .filter((row) => typeof row.profit === 'number')
      .sort((a, b) => Number(b.profit) - Number(a.profit));
    if (byProfit.length > 0 && hasProfit) {
      const best = byProfit[0];
      const name = stringRowValue({ ...topCategories, rows: [best] }, 0, topCategories.groupBy ?? '');
      const profit = Number(best.profit);
      insights.push(leader(
        'category-profit-leader',
        'leader',
        `${name} is the most profitable category`,
        `${name} produced ${profit.toLocaleString('en-US')} in profit, the highest of any category.`,
        dataset,
        'profit',
        profit,
        'currency',
        'positive'
      ));
      const worst = byProfit[byProfit.length - 1];
      if (byProfit.length > 1 && Number(worst.profit) < 0) {
        const worstName = stringRowValue({ ...topCategories, rows: [worst] }, 0, topCategories.groupBy ?? '');
        insights.push(leader(
          'category-loss',
          'risk',
          `${worstName} is loss-making`,
          `${worstName} lost ${Math.abs(Number(worst.profit)).toLocaleString('en-US')}. Review pricing, discounts and costs for this category.`,
          dataset,
          'profit',
          Number(worst.profit),
          'currency',
          'warning'
        ));
      }
    }
  }

  if (topProducts && topProducts.rows.length > 0) {
    const top = stringRowValue(topProducts, 0, topProducts.groupBy ?? '');
    const topRevenue = numericRowValue(topProducts, 0, 'revenue');
    if (top && topRevenue !== null) {
      insights.push(leader(
        'product-selling-leader',
        'leader',
        `${top} is the highest-revenue product`,
        `${top} generated ${topRevenue.toLocaleString('en-US')} in revenue, the highest of any product.`,
        dataset,
        'revenue',
        topRevenue,
        'currency',
        'positive'
      ));
    }

    const byProfit = [...topProducts.rows]
      .filter((row) => typeof row.profit === 'number')
      .sort((a, b) => Number(b.profit) - Number(a.profit));
    if (byProfit.length > 0) {
      const best = byProfit[0];
      const name = stringRowValue({ ...topProducts, rows: [best] }, 0, topProducts.groupBy ?? '');
      const profit = Number(best.profit);
      insights.push(leader(
        'product-profit-leader',
        'leader',
        `${name} is the most profitable product`,
        `${name} produced ${profit.toLocaleString('en-US')} in profit, the highest of any product.`,
        dataset,
        'profit',
        profit,
        'currency',
        'positive'
      ));

      const thin = byProfit
        .filter((row) => {
          const revenue = typeof row.revenue === 'number' ? row.revenue : 0;
          const margin = revenue > 0 ? (Number(row.profit) / revenue) * 100 : null;
          return margin !== null && margin < 15 && revenue > 0;
        })
        .sort((a, b) => Number(a.profit) - Number(b.profit))[0];
      if (thin) {
        const name = stringRowValue({ ...topProducts, rows: [thin] }, 0, topProducts.groupBy ?? '');
        const revenue = Number(thin.revenue);
        const margin = round((Number(thin.profit) / revenue) * 100);
        insights.push(leader(
          'product-thin-margin',
          'margin',
          `${name} has a thin ${margin}% margin`,
          `${name} generated ${revenue.toLocaleString('en-US')} in revenue but only ${Number(thin.profit).toLocaleString('en-US')} in profit. Pricing or cost structure may need attention.`,
          dataset,
          'margin_percent',
          margin,
          'percent',
          'warning'
        ));
      }
    }
  }

  if (summary.marginPercent !== null) {
    const severity = summary.marginPercent < 10 ? 'warning' : summary.marginPercent >= 25 ? 'positive' : 'neutral';
    insights.push(leader(
      'overall-margin',
      'margin',
      `Overall profit margin is ${summary.marginPercent}%`,
      `Across ${summary.orders ?? summary.rowCount} orders, revenue was ${(summary.revenue ?? 0).toLocaleString('en-US')} and profit was ${(summary.profit ?? 0).toLocaleString('en-US')}.`,
      dataset,
      'margin_percent',
      summary.marginPercent,
      'percent',
      severity
    ));
  }

  if (columns.discount) {
    const discountValues = rows
      .map((row) => toNumber(row[columns.discount as string]))
      .filter((value): value is number => value !== null);
    if (discountValues.length > 0) {
      const discounted = discountValues.filter((value) => value > 0);
      if (discounted.length > 0) {
        const share = round((discounted.length / discountValues.length) * 100);
        const average = round(discounted.reduce((total, value) => total + value, 0) / discounted.length);
        const normalizedAverage = average > 1 ? average : round(average * 100);
        insights.push(leader(
          'discount-usage',
          'discount',
          `${share}% of orders carry a discount`,
          `Discounted orders averaged ${normalizedAverage}% off. Monitor whether discounting is protecting volume or eroding margin.`,
          dataset,
          'discount_percent',
          normalizedAverage,
          'percent',
          share >= 60 ? 'warning' : 'neutral'
        ));
      }
    }
  }

  if (trends.length >= 2) {
    const latest = trends[trends.length - 1];
    const previous = trends[trends.length - 2];
    if (previous.revenue > 0) {
      const change = round(((latest.revenue - previous.revenue) / previous.revenue) * 100);
      insights.push(leader(
        'revenue-trend',
        'trend',
        `Revenue ${change >= 0 ? 'grew' : 'declined'} ${Math.abs(change)}% in ${latest.period}`,
        `Revenue moved from ${previous.revenue.toLocaleString('en-US')} in ${previous.period} to ${latest.revenue.toLocaleString('en-US')} in ${latest.period}.`,
        dataset,
        'revenue_change_percent',
        change,
        'percent',
        change >= 10 ? 'positive' : change <= -10 ? 'warning' : 'neutral'
      ));
    }
  }

  if (!hasRevenue && !hasProfit) {
    insights.push(leader(
      'no-financial-columns',
      'risk',
      'No revenue or profit columns detected',
      'This file has rows but no recognisable revenue/profit column, so financial insights are unavailable. Add a revenue or profit column to unlock them.',
      dataset,
      'columns',
      dataset.columns.map((column) => column.name).join(', '),
      'text',
      'warning'
    ));
  }

  return insights;
}

/** Suggestions are clearly marked as AI-style recommendations, never verified facts. */
export function buildSuggestedFocus(
  dataset: DatasetRecord,
  summary: AnalyticsSummary,
  topCategories: AnalyticsQueryResult | null,
  topProducts: AnalyticsQueryResult | null,
  insights: VerifiedInsight[]
): SuggestedFocus[] {
  const focus: SuggestedFocus[] = [];
  const topCategory = topCategories && topCategories.rows.length > 0
    ? stringRowValue(topCategories, 0, topCategories.groupBy ?? '')
    : null;
  const topProduct = topProducts && topProducts.rows.length > 0
    ? stringRowValue(topProducts, 0, topProducts.groupBy ?? '')
    : null;
  const warning = insights.find((insight) => insight.severity === 'warning');

  if (topCategory) {
    focus.push({
      id: `focus-grow-${slug(topCategory)}`,
      title: `Protect and grow ${topCategory}`,
      detail: `Build campaigns, bundles and stock plans around ${topCategory}, which currently leads revenue for ${dataset.name}.`,
      basedOn: ['category-selling-leader'],
      verified: false
    });
  }
  if (topProduct) {
    focus.push({
      id: `focus-product-${slug(topProduct)}`,
      title: `Scale ${topProduct}`,
      detail: `Feature ${topProduct} in merchandising and cross-sell recommendations, since it leads product revenue.`,
      basedOn: ['product-selling-leader'],
      verified: false
    });
  }
  if (warning) {
    focus.push({
      id: `focus-fix-${warning.id}`,
      title: `Address ${warning.title.toLowerCase()}`,
      detail: warning.detail,
      basedOn: [warning.id],
      verified: false
    });
  }
  if (summary.marginPercent !== null && summary.marginPercent < 25) {
    focus.push({
      id: 'focus-margin',
      title: 'Improve margin efficiency',
      detail: `The current ${summary.marginPercent}% margin has room to improve. Audit discounting, shipping costs and low-margin products before increasing spend.`,
      basedOn: ['overall-margin'],
      verified: false
    });
  }

  return focus.slice(0, 5);
}

function slug(value: string): string {
  return normalize(value).replace(/\s+/g, '-').slice(0, 40) || 'item';
}

export type AnalyticsBundle = {
  analytics: BusinessAnalytics;
  datasets: Array<{ dataset: DatasetRecord; rows: DatasetRow[] }>;
};

/** Loads every persisted dataset and builds the full analytics view. */
export function getBusinessAnalytics(store: DocumentStore): BusinessAnalytics {
  const datasets = store.listDatasets()
    .map((dataset) => ({ dataset, rows: store.getDatasetRows(dataset.documentId) }))
    .filter((entry) => entry.rows.length > 0);

  if (datasets.length === 0) {
    return {
      generatedAt: new Date().toISOString(),
      datasets: [],
      summary: null,
      topCategories: null,
      topProducts: null,
      trends: [],
      insights: [],
      suggestedFocus: []
    };
  }

  // Prefer the dataset that exposes financial metrics, then the largest one.
  const ranked = [...datasets].sort((a, b) => {
    const aScore = (datasetHasMetrics(a.dataset) ? 1 : 0) * 1_000_000 + a.rows.length;
    const bScore = (datasetHasMetrics(b.dataset) ? 1 : 0) * 1_000_000 + b.rows.length;
    return bScore - aScore;
  });
  const primary = ranked[0];
  const summaries = datasets.map((entry) => summarizeDataset(entry.dataset, entry.rows));
  const summary = summarizeDataset(primary.dataset, primary.rows);

  const columns = resolveColumns(primary.dataset);
  const categoryColumn = columns.category
    ? columnByName(primary.dataset, columns.category)
    : undefined;
  const productColumn = columns.product
    ? columnByName(primary.dataset, columns.product)
    : undefined;

  const topCategories = categoryColumn
    ? topBreakdown(primary.dataset, primary.rows, categoryColumn.name, 'Revenue by category')
    : null;
  const topProducts = productColumn
    ? topBreakdown(primary.dataset, primary.rows, productColumn.name, 'Revenue by product')
    : null;
  const trends = buildTrends(primary.dataset, primary.rows);
  const insights = buildInsights(primary.dataset, primary.rows, summary, topCategories, topProducts, trends);
  const suggestedFocus = buildSuggestedFocus(primary.dataset, summary, topCategories, topProducts, insights);

  return {
    generatedAt: new Date().toISOString(),
    datasets: summaries,
    summary,
    topCategories,
    topProducts,
    trends,
    insights,
    suggestedFocus
  };
}

export type { MetricOp };
