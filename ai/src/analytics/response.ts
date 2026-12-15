import { buildSources } from '../context/builder.js';
import type { Config } from '../config.js';
import { generateAnswer, toSourceReferences } from '../response/generator.js';
import type { RetrievedChunk } from '../vector/pinecone-client.js';
import type { EmitEvent, SourceReference } from '../types.js';
import type { AnalyticsQueryResult } from './types.js';
import type { ExecutedAnalyticsPlan } from './planner.js';

const EXCERPT_LENGTH = 600;

function cell(value: string | number | null): string {
  if (value === null) return 'unknown';
  return String(value);
}

function formatResult(result: AnalyticsQueryResult): string {
  const lines: string[] = [
    `Query: ${result.label}`,
    `Grouped by: ${result.groupBy ?? 'none (overall totals)'}`,
    `Matched rows: ${result.matchedRows}`,
    `Columns: ${result.columns.join(' | ')}`
  ];
  if (result.rows.length === 0) {
    lines.push('Rows: none');
    return lines.join('\n');
  }
  lines.push('Rows (highest first unless otherwise labelled):');
  for (const row of result.rows) {
    lines.push(result.columns.map((column) => cell(row[column] ?? null)).join(' | '));
  }
  if (result.limited) lines.push('Note: rows were limited for display.');
  return lines.join('\n');
}

/**
 * Builds the verified computed evidence block that is given to the LLM as a
 * normal source. Every number in this block comes from the deterministic
 * engine, so the model can only quote it rather than invent it.
 */
export function formatAnalyticsEvidence(plan: ExecutedAnalyticsPlan): string {
  const summary = plan.results.length > 0 ? plan.results[0] : null;
  const lines: string[] = [
    'Computed analytics (verified deterministic calculations, not estimates).',
    `Dataset: ${plan.dataset.name}`,
    `Sheet: ${plan.dataset.sheetName}`,
    `Total rows in dataset: ${plan.rows.length}`,
    `Columns: ${plan.dataset.columns.map((column) => `${column.name} (${column.type})`).join(', ')}`,
    summary ? `Primary query matched ${summary.matchedRows} rows.` : '',
    '',
    ...plan.results.flatMap((result, index) => [
      `Result ${index + 1}:`,
      formatResult(result),
      ''
    ]),
    'Interpretation rules:',
    '- The values above are the authoritative answer. Quote them exactly; do not round or re-estimate them.',
    '- If the user asks for a metric that is not present above, say it is not available instead of inventing it.',
    '- Any recommendation is a suggestion, not a verified fact, and should be labelled as a suggestion.'
  ];
  return lines.join('\n');
}

/** Creates a citable source backed by the computed analytics result. */
export function buildAnalyticsSource(plan: ExecutedAnalyticsPlan): RetrievedChunk {
  const fullText = formatAnalyticsEvidence(plan);
  const excerpt = fullText.length > EXCERPT_LENGTH ? `${fullText.slice(0, EXCERPT_LENGTH - 1)}…` : fullText;
  return {
    id: `${plan.dataset.documentId}:analytics`,
    score: 1,
    metadata: {
      documentId: plan.dataset.documentId,
      documentName: plan.dataset.name,
      fileType: plan.dataset.fileType,
      chunkId: `${plan.dataset.documentId}:analytics`,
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

export type AnalyticsAnswer = {
  answer: string;
  sources: SourceReference[];
  sourceChunk: RetrievedChunk;
  sourceMap: ReturnType<typeof buildSources>['sources'];
};

/**
 * Has the LLM explain pre-computed results. The computed evidence is passed as
 * the only source; the model never sees the raw rows and cannot recalculate.
 */
export async function generateAnalyticsAnswer(
  config: Config,
  question: string,
  plan: ExecutedAnalyticsPlan,
  emit: EmitEvent,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
  options: { temperature?: number; topP?: number; numPredict?: number } = {}
): Promise<AnalyticsAnswer> {
  const sourceChunk = buildAnalyticsSource(plan);
  const { sources, labelled } = buildSources([sourceChunk]);
  const answer = await generateAnswer(
    config,
    question,
    labelled,
    null,
    emit,
    signal,
    fetchImpl,
    options
  );
  return {
    answer,
    sources: toSourceReferences(labelled, sources),
    sourceChunk,
    sourceMap: sources
  };
}
