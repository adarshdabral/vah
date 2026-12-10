import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const projectRoot = fileURLToPath(new URL('../..', import.meta.url));

function loadLocalEnv(): void {
  try {
    process.loadEnvFile('.env');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
  }
}

const urlString = z.string().min(1).refine((value) => {
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}, 'must be a valid URL');

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().max(65535).default(5000),
  HOST: z.string().min(1).default('127.0.0.1'),
  AI_ENGINE_TOKEN: z.string().min(1),
  OLLAMA_BASE_URL: urlString.default('http://127.0.0.1:11434'),
  OLLAMA_CHAT_MODEL: z.string().min(1).default('qwen3.5:4b'),
  OLLAMA_EMBEDDING_MODEL: z.string().min(1).default('nomic-embed-text'),
  OLLAMA_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(120000),
  PINECONE_API_KEY: z.string().default(''),
  PINECONE_INDEX_NAME: z.string().min(1).default('knowledge-ai'),
  PINECONE_INDEX_HOST: z.string().default(''),
  PINECONE_CLOUD: z.string().default(''),
  PINECONE_REGION: z.string().default(''),
  VECTOR_METRIC: z.enum(['cosine', 'euclidean', 'dotproduct']).default('cosine'),
  DOCUMENTS_DIR: z.string().min(1).default('documents'),
  STORAGE_DB_PATH: z.string().min(1).default('storage/ingestion.sqlite'),
  AUTO_INGEST_ON_START: z.enum(['true', 'false']).default('true').transform((value) => value === 'true'),
  AUTO_INGEST_POLL_MS: z.coerce.number().int().nonnegative().default(15000),
  CHUNK_SIZE: z.coerce.number().int().positive().default(1000),
  CHUNK_OVERLAP: z.coerce.number().int().nonnegative().default(150),
  RETRIEVAL_TOP_K: z.coerce.number().int().positive().default(8),
  SIMILARITY_THRESHOLD: z.coerce.number().min(0).max(1).default(0.65),
  EMBEDDING_BATCH_SIZE: z.coerce.number().int().positive().default(32),
  SUMMARIZATION_BATCH_CHARS: z.coerce.number().int().positive().default(12000)
}).refine((config) => config.CHUNK_OVERLAP < config.CHUNK_SIZE, {
  path: ['CHUNK_OVERLAP'],
  message: 'must be smaller than CHUNK_SIZE'
});

export type Config = z.infer<typeof envSchema>;

export function loadConfig(): Config {
  loadLocalEnv();
  const parsed = envSchema.parse(process.env);

  return {
    ...parsed,
    DOCUMENTS_DIR: resolve(projectRoot, parsed.DOCUMENTS_DIR),
    STORAGE_DB_PATH: resolve(projectRoot, parsed.STORAGE_DB_PATH)
  };
}
