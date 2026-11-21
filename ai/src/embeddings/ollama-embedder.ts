import type { Config } from '../config.js';

export type Embedder = {
  embed(texts: string[]): Promise<number[][]>;
  readonly model: string;
};

type EmbedResponse = {
  embeddings?: number[][];
  error?: string;
};

export function createOllamaEmbedder(config: Config, fetchImpl: typeof fetch = fetch): Embedder {
  const url = `${config.OLLAMA_BASE_URL.replace(/\/+$/, '')}/api/embed`;

  async function embedBatch(texts: string[]): Promise<number[][]> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.OLLAMA_REQUEST_TIMEOUT_MS);

    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: config.OLLAMA_EMBEDDING_MODEL, input: texts }),
        signal: controller.signal
      });
      if (!response.ok) {
        throw new Error(`Ollama embedding failed with status ${response.status}`);
      }

      const payload = (await response.json()) as EmbedResponse;
      if (payload.error) throw new Error(payload.error);
      if (!payload.embeddings || payload.embeddings.length !== texts.length) {
        throw new Error('Ollama returned an unexpected number of embeddings');
      }

      const dimensions = new Set(payload.embeddings.map((vector) => vector.length));
      if (dimensions.size !== 1) {
        throw new Error('Embedding dimensions are inconsistent');
      }
      return payload.embeddings;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    model: config.OLLAMA_EMBEDDING_MODEL,
    async embed(texts: string[]): Promise<number[][]> {
      if (texts.length === 0) return [];
      const vectors: number[][] = [];
      for (let offset = 0; offset < texts.length; offset += config.EMBEDDING_BATCH_SIZE) {
        vectors.push(...await embedBatch(texts.slice(offset, offset + config.EMBEDDING_BATCH_SIZE)));
      }
      return vectors;
    }
  };
}
