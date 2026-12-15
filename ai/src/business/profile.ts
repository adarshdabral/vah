import { createHash } from 'node:crypto';
import type { Config } from '../config.js';
import type { Embedder } from '../embeddings/ollama-embedder.js';
import { ingestVirtualDocument } from '../ingestion/pipeline.js';
import type { ParsedPage } from '../parsing/types.js';
import type { BusinessProfileRecord, DocumentStore } from '../storage/database.js';
import type { VectorStore } from '../vector/pinecone-client.js';

export const PROFILE_DOCUMENT_ID = 'business-profile';
export const PROFILE_DOCUMENT_NAME = 'Business profile';

export const PROFILE_FIELDS = [
  ['businessName', 'Business name'],
  ['overview', 'Business overview'],
  ['category', 'Business category'],
  ['productsServices', 'Products and services'],
  ['targetAudience', 'Target audience'],
  ['objectives', 'Business objectives'],
  ['challenges', 'Current challenges'],
  ['competitors', 'Competitors'],
  ['pricingPositioning', 'Pricing and positioning'],
  ['additionalInformation', 'Additional information']
] as const;

export type BusinessProfileField = (typeof PROFILE_FIELDS)[number][0];
export type BusinessProfileData = Partial<Record<BusinessProfileField, string>>;

export type ProfileCompleteness = {
  percentage: number;
  completedSections: number;
  totalSections: number;
  missingSections: Array<{ field: BusinessProfileField; label: string }>;
};

const FIELD_LABELS = new Map<string, string>(PROFILE_FIELDS.map(([field, label]) => [field, label]));

export function isProfileField(value: string): value is BusinessProfileField {
  return FIELD_LABELS.has(value);
}

/** Keeps only known fields and trims values. Empty strings intentionally clear a section. */
export function normalizeProfileData(input: Record<string, unknown>): BusinessProfileData {
  const data: BusinessProfileData = {};
  for (const [field] of PROFILE_FIELDS) {
    const value = input[field];
    if (typeof value === 'string') {
      data[field] = value.trim();
    }
  }
  return data;
}

/** Partial update: fields omitted from the patch keep their previously saved value. */
export function mergeProfileData(
  current: BusinessProfileData,
  patch: BusinessProfileData
): BusinessProfileData {
  const merged: BusinessProfileData = { ...current };
  for (const [field] of PROFILE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(patch, field)) {
      merged[field] = patch[field] ?? '';
    }
  }
  return merged;
}

export function profileCompleteness(data: BusinessProfileData): ProfileCompleteness {
  const missing: Array<{ field: BusinessProfileField; label: string }> = [];
  for (const [field, label] of PROFILE_FIELDS) {
    if (!String(data[field] ?? '').trim()) missing.push({ field, label });
  }
  const total = PROFILE_FIELDS.length;
  const completed = total - missing.length;
  return {
    percentage: Math.round((completed / total) * 100),
    completedSections: completed,
    totalSections: total,
    missingSections: missing
  };
}

export function profileToText(data: BusinessProfileData): string {
  const blocks: string[] = [];
  for (const [field, label] of PROFILE_FIELDS) {
    const value = String(data[field] ?? '').trim();
    if (!value) continue;
    blocks.push(`${label}: ${value}`);
  }
  return blocks.join('\n\n');
}

/**
 * Converts the profile into section-labelled pages so that chunks retain the
 * business section they came from. Empty profiles produce no pages.
 */
export function profileToPages(data: BusinessProfileData): ParsedPage[] {
  const pages: ParsedPage[] = [];
  for (const [field, label] of PROFILE_FIELDS) {
    const value = String(data[field] ?? '').trim();
    if (!value) continue;
    pages.push({
      pageNumber: pages.length + 1,
      text: `Business profile — ${label}\n${label}: ${value}`
    });
  }
  return pages;
}

export function profileChecksum(data: BusinessProfileData): string {
  return createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

export type ProfileIndexResult = {
  indexed: boolean;
  chunkCount: number;
  error: string | null;
};

/**
 * Re-indexes the profile as a virtual knowledge document. A failed indexing
 * attempt never rolls back the persisted profile; the caller is told so it can
 * surface the warning and retry later.
 */
export async function indexBusinessProfile(
  profile: BusinessProfileRecord,
  config: Config,
  store: DocumentStore,
  embedder: Embedder,
  vectorStore: VectorStore
): Promise<ProfileIndexResult> {
  const pages = profileToPages(profile.data as BusinessProfileData);
  if (pages.length === 0) {
    return { indexed: false, chunkCount: 0, error: 'Profile is empty' };
  }

  try {
    await ingestVirtualDocument({
      id: PROFILE_DOCUMENT_ID,
      relativePath: '__virtual__/business-profile',
      name: PROFILE_DOCUMENT_NAME,
      fileType: 'profile',
      sourceType: 'business_profile',
      checksum: profileChecksum(profile.data as BusinessProfileData),
      size: profileToText(profile.data as BusinessProfileData).length,
      metadata: { sourceType: 'business_profile', profileVersion: profile.version },
      pages
    }, config, store, embedder, vectorStore);

    const stored = store.getDocument(PROFILE_DOCUMENT_ID);
    return { indexed: stored?.status === 'indexed', chunkCount: stored?.chunkCount ?? 0, error: stored?.error ?? null };
  } catch (error) {
    return {
      indexed: false,
      chunkCount: 0,
      error: error instanceof Error ? error.message : String(error)
    };
  }
}
