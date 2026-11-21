import type { RetrievedChunk } from '../vector/pinecone-client.js';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'when', 'where', 'which', 'who',
  'does', 'did', 'how', 'why', 'are', 'was', 'were', 'has', 'have', 'can', 'could', 'would',
  'should', 'about', 'into', 'your', 'their', 'there', 'been', 'being', 'please', 'tell', 'show'
]);

export type SufficiencyResult = {
  sufficient: boolean;
  reason: string;
  coverage: number;
  topScore: number;
  candidateCount: number;
  uniqueDocuments: number;
};

export function evaluateEvidence(
  query: string,
  candidates: RetrievedChunk[],
  threshold: number
): SufficiencyResult {
  const terms = [...new Set(
    query.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)
      .filter((term) => term.length > 3 && !STOP_WORDS.has(term))
  )];
  const evidence = candidates.map((candidate) => candidate.metadata.excerpt.toLowerCase()).join(' ');
  const matched = terms.filter((term) => evidence.includes(term));
  const coverage = terms.length === 0 ? 1 : matched.length / terms.length;
  const topScore = candidates[0]?.score ?? 0;
  const uniqueDocuments = new Set(candidates.map((candidate) => candidate.metadata.documentId)).size;
  const evidenceLength = evidence.trim().length;

  const sufficient = topScore >= threshold
    && uniqueDocuments >= 1
    && evidenceLength >= 120
    && (coverage >= 0.4 || candidates.length >= 4);

  let reason = 'evidence accepted';
  if (candidates.length === 0) reason = 'no candidate chunks returned';
  else if (topScore < threshold) reason = `top similarity ${topScore.toFixed(3)} below threshold ${threshold}`;
  else if (coverage < 0.4 && candidates.length < 4) reason = `low query-term coverage (${coverage.toFixed(2)})`;
  else if (evidenceLength < 120) reason = 'evidence too short';

  return {
    sufficient,
    reason,
    coverage,
    topScore,
    candidateCount: candidates.length,
    uniqueDocuments
  };
}
