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
  PORT: z.coerce.number().int().positive().max(65535).default(4000),
  HOST: z.string().min(1).default('127.0.0.1'),
  FRONTEND_ORIGIN: urlString.default('http://127.0.0.1:5500'),
  AI_ENGINE_URL: urlString.default('http://127.0.0.1:5000'),
  AI_ENGINE_TOKEN: z.string().default(''),
  AI_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(120000),
  ANALYTICS_ENGINE_URL: urlString.default('http://127.0.0.1:8000'),
  ANALYTICS_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(120000),
  STORAGE_DB_PATH: z.string().min(1).default('storage/conversations.sqlite')
});

export type Config = z.infer<typeof envSchema>;

export function loadConfig(): Config {
  loadLocalEnv();
  const parsed = envSchema.parse(process.env);
  return {
    ...parsed,
    STORAGE_DB_PATH: resolve(projectRoot, parsed.STORAGE_DB_PATH)
  };
}
