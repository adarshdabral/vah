import { DocumentStore } from '../src/storage/database.js';
import type { Config } from '../src/config.js';
import type { Runtime } from '../src/runtime.js';
import type { VectorStore } from '../src/vector/pinecone-client.js';
import type { Embedder } from '../src/embeddings/ollama-embedder.js';

export function makeConfig(overrides: Partial<Config> = {}): Config {
  return {
    PORT: 5000,
    HOST: '127.0.0.1',
    AI_ENGINE_TOKEN: 'test-token',
    OLLAMA_BASE_URL: 'http://127.0.0.1:11434',
    OLLAMA_CHAT_MODEL: 'qwen3.5:4b',
    OLLAMA_EMBEDDING_MODEL: 'nomic-embed-text',
    OLLAMA_REQUEST_TIMEOUT_MS: 30000,
    PINECONE_API_KEY: 'test-key',
    PINECONE_INDEX_NAME: 'knowledge-ai',
    PINECONE_INDEX_HOST: 'knowledge-ai.test.pinecone.io',
    PINECONE_CLOUD: 'aws',
    PINECONE_REGION: 'us-east-1',
    VECTOR_METRIC: 'cosine',
    DOCUMENTS_DIR: '/tmp/knowledge-ai-test-documents',
    STORAGE_DB_PATH: ':memory:',
    CHUNK_SIZE: 1000,
    CHUNK_OVERLAP: 150,
    RETRIEVAL_TOP_K: 8,
    SIMILARITY_THRESHOLD: 0.65,
    EMBEDDING_BATCH_SIZE: 32,
    SUMMARIZATION_BATCH_CHARS: 12000,
    ...overrides
  };
}

export function fakeEmbedder(dimensions = 768): Embedder {
  return {
    model: 'test-embed',
    async embed(texts: string[]): Promise<number[][]> {
      return texts.map((text, index) => {
        const vector = Array.from({ length: dimensions }, () => 0.01);
        vector[index % dimensions] = 1;
        vector[text.length % dimensions] += 0.1;
        return vector;
      });
    }
  };
}

export function fakeVectorStore(): VectorStore {
  const stored = new Map<string, { values: number[]; metadata: Record<string, unknown> }>();
  return {
    async ensureReady() {},
    async upsert(records) {
      for (const record of records) stored.set(record.id, { values: record.values, metadata: record.metadata as Record<string, unknown> });
    },
    async query(): Promise<[]> {
      return [];
    },
    async existingIds(ids: string[]): Promise<Set<string>> {
      return new Set(ids.filter((id) => stored.has(id)));
    },
    async deleteDocument(documentId: string): Promise<void> {
      for (const id of [...stored.keys()]) {
        if (id.startsWith(`${documentId}:`)) stored.delete(id);
      }
    },
    async deleteByFilter(filter: Record<string, unknown>): Promise<void> {
      const datasetId = (filter as any)?.datasetId?.['$eq'];
      if (typeof datasetId !== 'string') return;
      for (const [id, rec] of [...stored.entries()]) {
        if (rec.metadata?.datasetId === datasetId) stored.delete(id);
      }
    },
    async dimension(): Promise<number> {
      return 768;
    }
  };
}

export function makeRuntime(config = makeConfig()): Runtime {
  const store = new DocumentStore(':memory:');
  return {
    config,
    store,
    embedder: fakeEmbedder(),
    vectorStore: fakeVectorStore(),
    orchestrator: {
      async run({ requestId, emit }) {
        emit({ type: 'token', content: 'stub answer' });
        return {
          answer: 'stub answer',
          intent: 'QUESTION_ANSWERING',
          abstained: false,
          sources: [],
          validation: { evidenceSufficient: true, grounded: true, conflictDetected: false }
        };
      }
    }
  };
}
