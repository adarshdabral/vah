import type { DocumentStore } from '../storage/database.js';
import type { RetrievedChunk } from '../vector/pinecone-client.js';
import { getBusinessAnalytics } from './engine.js';
import type { AnalyticsQueryResult } from './types.js';

const EXCERPT_LENGTH = 600;

function money(value: number | null): string {
  return value === null ? 'not available' : value.toLocaleString('en-US');
}

function resultLines(result: AnalyticsQueryResult): string[] {
  const lines = [`${result.label} (matched ${result.matchedRows} rows):`];
  for (const row of result.rows.slice(0, 6)) {
    const parts = result.columns
      .map((column) => `${column}=${row[column] === null ? 'unknown' : row[column]}`)
      .join(', ');
    lines.push(`- ${parts}`);
  }
  return lines;
}

/**
 * Deterministic analytics digest used as strategy evidence. Numbers are
 * computed by the engine, so a strategy can cite them as verified facts.
 */
export function formatAnalyticsDigest(store: DocumentStore): string | null {
  const analytics = getBusinessAnalytics(store);
  if (!analytics.summary) return null;
  const summary = analytics.summary;

  const lines: string[] = [
    'Verified business analytics (deterministic calculations from uploaded structured data).',
    `Dataset: ${summary.datasetName}`,
    `Rows analysed: ${summary.rowCount}`,
    `Revenue: ${money(summary.revenue)}; Profit: ${money(summary.profit)}; Orders: ${summary.orders ?? 'not available'}`,
    `Average order value: ${money(summary.averageOrderValue)}; Profit margin: ${summary.marginPercent === null ? 'not available' : `${summary.marginPercent}%`}`,
    `Products: ${summary.products ?? 'not available'}; Customers: ${summary.customers ?? 'not available'}; Categories: ${summary.categories ?? 'not available'}`,
    summary.dateRange ? `Date range: ${summary.dateRange.from} to ${summary.dateRange.to}` : ''
  ].filter(Boolean);

  if (analytics.topCategories) {
    lines.push('', ...resultLines(analytics.topCategories));
  }
  if (analytics.topProducts) {
    lines.push('', ...resultLines(analytics.topProducts));
  }
  if (analytics.trends.length > 0) {
    lines.push('', 'Monthly trend:');
    for (const point of analytics.trends.slice(-6)) {
      lines.push(`- ${point.period}: revenue=${point.revenue}, profit=${point.profit}, orders=${point.orders}`);
    }
  }
  if (analytics.insights.length > 0) {
    lines.push('', 'Detected findings (verified):');
    for (const insight of analytics.insights) {
      lines.push(`- ${insight.title}: ${insight.detail}`);
    }
  }
  if (analytics.suggestedFocus.length > 0) {
    lines.push('', 'Potential focus areas (AI suggestions, not verified facts):');
    for (const focus of analytics.suggestedFocus) {
      lines.push(`- ${focus.title}: ${focus.detail}`);
    }
  }

  return lines.join('\n');
}

/** Wraps the digest in the same citable chunk shape used by RAG sources. */
export function buildAnalyticsDigestChunk(store: DocumentStore): RetrievedChunk | null {
  const analytics = getBusinessAnalytics(store);
  if (!analytics.summary) return null;
  const fullText = formatAnalyticsDigest(store);
  if (!fullText) return null;
  const excerpt = fullText.length > EXCERPT_LENGTH ? `${fullText.slice(0, EXCERPT_LENGTH - 1)}…` : fullText;

  return {
    id: `${analytics.summary.datasetId}:analytics-digest`,
    score: 1,
    metadata: {
      documentId: analytics.summary.datasetId,
      documentName: analytics.summary.datasetName,
      fileType: 'xlsx',
      chunkId: `${analytics.summary.datasetId}:analytics-digest`,
      chunkIndex: -1,
      pageNumber: -1,
      checksum: '',
      embeddingModel: 'deterministic-analytics',
      excerpt,
      fullText,
      sourceType: 'file'
    }
  };
}
