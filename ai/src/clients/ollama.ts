import type { Config } from '../config.js';

const HEALTH_CHECK_TIMEOUT_MS = 2000;

export async function checkOllama(config: Config): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_CHECK_TIMEOUT_MS);

  try {
    const url = `${config.OLLAMA_BASE_URL.replace(/\/+$/, '')}/api/tags`;
    const response = await fetch(url, { signal: controller.signal });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
