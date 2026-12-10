import type { ZodType } from 'zod';
import type { Config } from '../config.js';
import type { EmitEvent } from '../types.js';

export type ChatMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string;
};

export type GenerationOptions = {
  temperature?: number;
  topP?: number;
  numPredict?: number;
};

type OllamaChatResponse = {
  message?: { content?: string };
  error?: string;
};

type StreamChunk = {
  message?: { content?: string };
  error?: string;
  done?: boolean;
};

function chatUrl(config: Config): string {
  return `${config.OLLAMA_BASE_URL.replace(/\/+$/, '')}/api/chat`;
}

export async function completeJson<T>(
  config: Config,
  schema: ZodType<T>,
  messages: ChatMessage[],
  fetchImpl: typeof fetch = fetch
): Promise<T> {
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.OLLAMA_REQUEST_TIMEOUT_MS);

    try {
      const response = await fetchImpl(chatUrl(config), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: config.OLLAMA_CHAT_MODEL,
          messages: attempt === 0 ? messages : [
            ...messages,
            { role: 'user', content: 'Return only valid JSON matching the requested schema.' }
          ],
          format: 'json',
          stream: false,
          think: false,
          options: { temperature: 0, num_predict: 1024 }
        }),
        signal: controller.signal
      });
      if (!response.ok) throw new Error(`Ollama chat failed with status ${response.status}`);

      const payload = (await response.json()) as OllamaChatResponse;
      if (payload.error) throw new Error(payload.error);
      return schema.parse(JSON.parse(payload.message?.content ?? ''));
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError ?? new Error('Structured generation failed');
}

export async function completeText(
  config: Config,
  messages: ChatMessage[],
  fetchImpl: typeof fetch = fetch,
  options: GenerationOptions = {}
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.OLLAMA_REQUEST_TIMEOUT_MS);

  try {
    const response = await fetchImpl(chatUrl(config), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: config.OLLAMA_CHAT_MODEL,
        messages,
        stream: false,
        think: false,
        options: {
          temperature: options.temperature ?? 0.2,
          top_p: options.topP ?? 0.9,
          num_predict: options.numPredict ?? 2048
        }
      }),
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`Ollama chat failed with status ${response.status}`);

    const payload = (await response.json()) as OllamaChatResponse;
    if (payload.error) throw new Error(payload.error);
    return payload.message?.content?.trim() ?? '';
  } finally {
    clearTimeout(timer);
  }
}

export async function streamText(
  config: Config,
  messages: ChatMessage[],
  emit: EmitEvent,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
  options: GenerationOptions = {}
): Promise<string> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(), config.OLLAMA_REQUEST_TIMEOUT_MS);

  try {
    const response = await fetchImpl(chatUrl(config), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: config.OLLAMA_CHAT_MODEL,
        messages,
        stream: true,
        think: false,
        options: {
          temperature: options.temperature ?? 0.2,
          top_p: options.topP ?? 0.9,
          num_predict: options.numPredict ?? 2048
        }
      }),
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`Ollama chat failed with status ${response.status}`);
    if (!response.body) throw new Error('Ollama returned no response body');

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let answer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        if (!line.trim()) continue;
        const chunk = JSON.parse(line) as StreamChunk;
        if (chunk.error) throw new Error(chunk.error);
        const content = chunk.message?.content ?? '';
        if (content) {
          answer += content;
          emit({ type: 'token', content });
        }
      }
    }

    return answer.trim();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}
