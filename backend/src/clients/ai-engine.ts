import type { Config } from '../config.js';
import { AppError } from '../errors.js';
import type { ErrorCode } from '../responses.js';

const HEALTH_CHECK_TIMEOUT_MS = 2000;

function baseUrl(config: Config): string {
  return config.AI_ENGINE_URL.replace(/\/+$/, '');
}

function headers(config: Config, requestId: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${config.AI_ENGINE_TOKEN}`,
    'X-Request-ID': requestId
  };
}

export async function checkAiEngine(config: Config): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_CHECK_TIMEOUT_MS);

  try {
    const response = await fetch(`${baseUrl(config)}/health`, { signal: controller.signal });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function streamChat(
  config: Config,
  requestId: string,
  body: unknown,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });

  try {
    return await fetchImpl(`${baseUrl(config)}/ai/chat`, {
      method: 'POST',
      headers: headers(config, requestId),
      body: JSON.stringify(body),
      signal: controller.signal
    });
  } catch (error) {
    if (controller.signal.aborted && !signal.aborted) {
      throw new AppError(504, 'UPSTREAM_TIMEOUT', 'AI Engine request timed out');
    }
    throw new AppError(502, 'UPSTREAM_ERROR', error instanceof Error ? error.message : 'AI Engine unavailable');
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

export async function requestAiJson<T>(
  config: Config,
  requestId: string,
  path: string,
  init: RequestInit = {},
  fetchImpl: typeof fetch = fetch
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.AI_REQUEST_TIMEOUT_MS);

  try {
    const response = await fetchImpl(`${baseUrl(config)}${path}`, {
      ...init,
      headers: { ...headers(config, requestId), ...(init.headers ?? {}) },
      signal: controller.signal
    });

    const payload = (await response.json()) as { data?: T; error?: { code?: string; message?: string } };
    if (!response.ok) {
      const code = (payload.error?.code ?? 'UPSTREAM_ERROR') as ErrorCode;
      throw new AppError(response.status, code, payload.error?.message ?? `AI Engine returned ${response.status}`);
    }
    if (!payload.data) throw new AppError(502, 'UPSTREAM_ERROR', 'AI Engine returned an invalid response');
    return payload.data;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(502, 'UPSTREAM_ERROR', error instanceof Error ? error.message : 'AI Engine unavailable');
  } finally {
    clearTimeout(timer);
  }
}
