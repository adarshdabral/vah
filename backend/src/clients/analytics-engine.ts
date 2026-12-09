import type { Config } from '../config.js';
import { AppError } from '../errors.js';

export async function requestAnalyticsJson<T>(config: Config, requestId: string, path: string, init: RequestInit = {}, fetchImpl: typeof fetch = fetch): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.ANALYTICS_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchImpl(`${config.ANALYTICS_ENGINE_URL.replace(/\/+$/, '')}${path}`, {
      ...init,
      headers: { 'X-Request-ID': requestId, ...(init.headers ?? {}) },
      signal: controller.signal
    });
    const payload = await response.json().catch(() => ({})) as any;
    if (!response.ok) {
      const msg = payload?.detail?.message || payload?.error?.message || payload?.detail || `Analytics engine returned ${response.status}`;
      throw new AppError(response.status, 'UPSTREAM_ERROR', String(msg), payload?.detail?.details ?? payload?.detail);
    }
    return (payload.data ?? payload) as T;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(502, 'UPSTREAM_ERROR', error instanceof Error ? error.message : 'Analytics engine unavailable');
  } finally {
    clearTimeout(timer);
  }
}
