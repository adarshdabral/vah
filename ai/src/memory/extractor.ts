import { z } from 'zod';
import type { Config } from '../config.js';
import { completeJson, type ChatMessage } from '../llm/ollama-client.js';

export const MEMORY_CATEGORIES = [
  'business_fact',
  'goal',
  'preference',
  'decision',
  'constraint',
  'challenge',
  'correction',
  'development'
] as const;

export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number];

export const MEMORY_CATEGORY_LABELS: Record<MemoryCategory, string> = {
  business_fact: 'Business fact',
  goal: 'Goal',
  preference: 'Preference',
  decision: 'Decision',
  constraint: 'Constraint',
  challenge: 'Challenge',
  correction: 'Correction',
  development: 'Business development'
};

export function isMemoryCategory(value: string): value is MemoryCategory {
  return (MEMORY_CATEGORIES as readonly string[]).includes(value);
}

export type ConversationTurnInput = {
  conversationId: string;
  assistantMessageId: string;
  messages: Array<{ id: string; role: 'user' | 'assistant'; content: string }>;
};

export type MemoryEvidence = {
  messageId: string;
  role: 'user';
  quote: string;
};

export type MemoryCandidate = {
  category: MemoryCategory;
  statement: string;
  confidence: number;
  evidence: MemoryEvidence[];
  isCorrection: boolean;
  supersedesStatement: string | null;
};

const llmSchema = z.object({
  memories: z.array(z.object({
    category: z.enum(MEMORY_CATEGORIES),
    statement: z.string().min(3).max(1500),
    confidence: z.number().min(0).max(1),
    evidenceQuote: z.string().min(3).max(1500),
    evidenceMessageId: z.string().optional(),
    isCorrection: z.boolean().optional(),
    supersedesStatement: z.string().max(1500).optional()
  })).max(20)
});

function canonical(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Lowercase, strip punctuation and collapse whitespace for stable comparisons. */
export function normalizeStatement(statement: string): string {
  return canonical(statement);
}

function containsQuote(content: string, quote: string): boolean {
  const haystack = canonical(content);
  const needle = canonical(quote);
  if (!needle) return false;
  return haystack.includes(needle);
}

function buildMessages(input: ConversationTurnInput): ChatMessage[] {
  const userMessages = input.messages.filter((message) => message.role === 'user');
  const transcript = input.messages
    .map((message) => `[${message.id}] ${message.role.toUpperCase()}: ${message.content}`)
    .join('\n\n');

  return [
    {
      role: 'system',
      content: [
        'You extract durable business knowledge that the USER explicitly stated in a conversation.',
        'Only extract information from USER messages. Assistant messages are context only and must never be treated as facts.',
        'Never turn assistant speculation, suggestions or generated recommendations into business memory.',
        'Only extract reusable knowledge: business facts, goals, preferences, decisions, constraints, challenges, explicit corrections, or relevant business developments.',
        'Do not extract greetings, questions, temporary requests, or information only implied by the assistant.',
        'For each memory provide: category, a concise self-contained statement, confidence between 0 and 1, and an evidenceQuote copied verbatim from one USER message.',
        'Set isCorrection=true only when the user explicitly corrects or replaces earlier information, and include supersedesStatement describing the earlier information.',
        `Allowed categories: ${MEMORY_CATEGORIES.join(', ')}.`,
        'Return ONLY JSON of the form {"memories":[{"category":"business_fact","statement":"...","confidence":0.9,"evidenceQuote":"...","evidenceMessageId":"...","isCorrection":false,"supersedesStatement":"..."}]}.',
        'If there is nothing durable to remember, return {"memories":[]}.'
      ].join('\n')
    },
    {
      role: 'user',
      content: userMessages.length === 0
        ? 'There are no user messages to analyze. Return {"memories":[]}.'
        : `Conversation transcript:\n\n${transcript}\n\nReturn the JSON now.`
    }
  ];
}

/**
 * Extracts candidate memories and drops anything whose evidence cannot be found
 * verbatim in a user-authored message. This is the hard guard against indexing
 * assistant speculation.
 */
export async function extractMemoryCandidates(
  config: Config,
  input: ConversationTurnInput,
  fetchImpl: typeof fetch = fetch
): Promise<MemoryCandidate[]> {
  const userMessages = input.messages.filter((message) => message.role === 'user');
  if (userMessages.length === 0) return [];

  const parsed = await completeJson(config, llmSchema, buildMessages(input), fetchImpl);
  const candidates: MemoryCandidate[] = [];
  const seen = new Set<string>();

  for (const item of parsed.memories) {
    const statement = item.statement.trim();
    const normalized = normalizeStatement(statement);
    if (normalized.length < 3 || seen.has(normalized)) continue;

    const explicitMessage = item.evidenceMessageId
      ? userMessages.find((message) => message.id === item.evidenceMessageId)
      : undefined;
    const supporting = explicitMessage && containsQuote(explicitMessage.content, item.evidenceQuote)
      ? explicitMessage
      : userMessages.find((message) => containsQuote(message.content, item.evidenceQuote));

    if (!supporting) continue;

    const confidence = Math.min(0.99, Math.max(0, item.confidence));
    if (confidence < 0.25) continue;

    seen.add(normalized);
    candidates.push({
      category: item.category,
      statement,
      confidence,
      evidence: [{ messageId: supporting.id, role: 'user', quote: item.evidenceQuote.trim() }],
      isCorrection: Boolean(item.isCorrection),
      supersedesStatement: item.supersedesStatement?.trim() || null
    });
  }

  return candidates;
}
