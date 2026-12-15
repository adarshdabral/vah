export type DatasetColumnType = 'number' | 'date' | 'string';

export type DatasetColumn = {
  name: string;
  type: DatasetColumnType;
};

export type DatasetCell = string | number | null;
export type DatasetRow = Record<string, DatasetCell>;

export type DatasetRecord = {
  documentId: string;
  name: string;
  fileType: string;
  sheetName: string;
  rowCount: number;
  columns: DatasetColumn[];
  createdAt: string;
  updatedAt: string;
};

export type MetricOp = 'sum' | 'avg' | 'min' | 'max' | 'count' | 'count_distinct';

export type AnalyticsMetric = {
  op: MetricOp;
  column?: string | null;
  alias: string;
};

export type AnalyticsFilterOp = '=' | '!=' | '>' | '>=' | '<' | '<=' | 'contains';

export type AnalyticsFilter = {
  column: string;
  op: AnalyticsFilterOp;
  value: string | number;
};

export type AnalyticsQuery = {
  label: string;
  groupBy?: string | null;
  metrics: AnalyticsMetric[];
  filters?: AnalyticsFilter[];
  sort?: { key: string; direction: 'asc' | 'desc' } | null;
  limit?: number | null;
};

export type AnalyticsPlan = {
  datasetId: string;
  queries: AnalyticsQuery[];
};

export type AnalyticsRow = Record<string, string | number | null>;

export type AnalyticsQueryResult = {
  label: string;
  groupBy: string | null;
  columns: string[];
  rows: AnalyticsRow[];
  matchedRows: number;
  limited: boolean;
};

export type AnalyticsExecution = {
  datasetId: string;
  datasetName: string;
  queries: AnalyticsQueryResult[];
};

export type AnalyticsSummary = {
  datasetId: string;
  datasetName: string;
  rowCount: number;
  columns: DatasetColumn[];
  revenue: number | null;
  profit: number | null;
  orders: number | null;
  averageOrderValue: number | null;
  marginPercent: number | null;
  products: number | null;
  customers: number | null;
  categories: number | null;
  dateRange: { from: string; to: string } | null;
};

export type VerifiedInsight = {
  id: string;
  kind: 'leader' | 'margin' | 'risk' | 'trend' | 'concentration' | 'discount';
  severity: 'positive' | 'neutral' | 'warning';
  title: string;
  detail: string;
  datasetId: string;
  datasetName: string;
  metric: string;
  value: number | string;
  unit: 'currency' | 'count' | 'percent' | 'text';
  verified: true;
};

export type SuggestedFocus = {
  id: string;
  title: string;
  detail: string;
  basedOn: string[];
  verified: false;
};

export type TrendPoint = {
  period: string;
  revenue: number;
  profit: number;
  orders: number;
};

export type BusinessAnalytics = {
  generatedAt: string;
  datasets: AnalyticsSummary[];
  summary: AnalyticsSummary | null;
  topCategories: AnalyticsQueryResult | null;
  topProducts: AnalyticsQueryResult | null;
  trends: TrendPoint[];
  insights: VerifiedInsight[];
  suggestedFocus: SuggestedFocus[];
};
