import { Pinecone, type Index } from '@pinecone-database/pinecone';
import type { Config } from '../config.js';

type MetadataValue = string | number | boolean | string[];

export type ChunkMetadata = Record<string, MetadataValue> & {
  documentId: string;
  documentName: string;
  fileType: string;
  chunkId: string;
  chunkIndex: number;
  pageNumber: number;
  checksum: string;
  embeddingModel: string;
  excerpt: string;
  /** Local-only full chunk text used for generation and grounding; not sent to Pinecone. */
  fullText?: string;
};

export type VectorRecord = {
  id: string;
  values: number[];
  metadata: ChunkMetadata;
};

export type RetrievedChunk = {
  id: string;
  score: number;
  metadata: ChunkMetadata;
};

export type VectorStore = {
  ensureReady(): Promise<void>;
  upsert(records: VectorRecord[]): Promise<void>;
  query(vector: number[], topK: number, documentId?: string): Promise<RetrievedChunk[]>;
  existingIds(ids: string[]): Promise<Set<string>>;
  deleteDocument(documentId: string): Promise<void>;
  deleteByFilter(filter: Record<string, unknown>): Promise<void>;
  dimension(): Promise<number>;
};

export function createPineconeStore(config: Config): VectorStore {
  if (!config.PINECONE_API_KEY) {
    throw new Error('PINECONE_API_KEY is required for the vector store');
  }

  const client = new Pinecone({ apiKey: config.PINECONE_API_KEY });
  let indexPromise: Promise<{ index: Index; dimension: number }> | null = null;

  async function resolveIndex(): Promise<{ index: Index; dimension: number }> {
    const existing = (await client.listIndexes()).indexes ?? [];
    let description = existing.find((item) => item.name === config.PINECONE_INDEX_NAME);

    if (!description) {
      if (!config.PINECONE_CLOUD || !config.PINECONE_REGION) {
        throw new Error('PINECONE_CLOUD and PINECONE_REGION are required to create the index');
      }
      await client.createIndex({
        name: config.PINECONE_INDEX_NAME,
        dimension: 768,
        metric: 'cosine',
        spec: { serverless: { cloud: config.PINECONE_CLOUD, region: config.PINECONE_REGION } }
      });
      for (let attempt = 0; attempt < 60; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        description = await client.describeIndex(config.PINECONE_INDEX_NAME);
        if (description.status?.ready) break;
      }
    } else {
      description = await client.describeIndex(config.PINECONE_INDEX_NAME);
    }

    if (!description?.status?.ready) {
      throw new Error(`Pinecone index ${config.PINECONE_INDEX_NAME} is not ready`);
    }
    if (description.dimension !== 768) {
      throw new Error(`Expected a 768-dimensional index but found ${description.dimension}`);
    }
    if (description.metric !== 'cosine') {
      throw new Error(`Expected cosine metric but found ${description.metric}`);
    }

    const host = config.PINECONE_INDEX_HOST || description.host;
    if (!host) throw new Error('Pinecone index host is unavailable');

    return {
      index: client.index({ host }),
      dimension: description.dimension
    };
  }

  function index(): Promise<{ index: Index; dimension: number }> {
    indexPromise ??= resolveIndex().catch((error: unknown) => {
      indexPromise = null;
      throw error;
    });
    return indexPromise;
  }

  return {
    async ensureReady(): Promise<void> {
      await index();
    },
    async upsert(records: VectorRecord[]): Promise<void> {
      if (records.length === 0) return;
      const { index: vectorIndex } = await index();
      await vectorIndex.upsert({ records });
    },
    async query(vector: number[], topK: number, documentId?: string): Promise<RetrievedChunk[]> {
      const { index: vectorIndex } = await index();
      const result = await vectorIndex.query({
        vector,
        topK,
        includeMetadata: true,
        ...(documentId ? { filter: { documentId: { $eq: documentId } } } : {})
      });

      return (result.matches ?? [])
        .filter((match) => match.metadata)
        .map((match) => ({
          id: match.id,
          score: match.score ?? 0,
          metadata: match.metadata as unknown as ChunkMetadata
        }));
    },
    async existingIds(ids: string[]): Promise<Set<string>> {
      if (ids.length === 0) return new Set();
      const { index: vectorIndex } = await index();
      const result = await vectorIndex.fetch({ ids });
      return new Set(Object.keys(result.records ?? {}));
    },
    async deleteDocument(documentId: string): Promise<void> {
      const { index: vectorIndex } = await index();
      try {
        await vectorIndex.deleteMany({ filter: { documentId: { $eq: documentId } } });
      } catch (error) {
        // Pinecone returns 404 when the namespace does not exist yet (empty index).
        // Deleting from an empty namespace is a successful no-op.
        const message = error instanceof Error ? error.message : String(error);
        if (/HTTP status 404|Namespace not found/i.test(message)) return;
        throw error;
      }
    },
    async deleteByFilter(filter: Record<string, unknown>): Promise<void> {
      const { index: vectorIndex } = await index();
      const maxAttempts = 4;
      let lastError: unknown;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
          await vectorIndex.deleteMany({ filter: filter as any });
          return;
        } catch (error) {
          lastError = error;
          const message = error instanceof Error ? error.message : String(error);
          if (/HTTP status 404|Namespace not found/i.test(message)) return;
          if (attempt < maxAttempts) {
            await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
          }
        }
      }
      throw lastError instanceof Error ? lastError : new Error(String(lastError));
    },
    async dimension(): Promise<number> {
      return (await index()).dimension;
    }
  };
}
