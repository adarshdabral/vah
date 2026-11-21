import type { Config } from './config.js';
import { createOllamaEmbedder } from './embeddings/ollama-embedder.js';
import { createOrchestrator, type Orchestrator } from './orchestrator.js';
import { DocumentStore } from './storage/database.js';
import { createPineconeStore, type VectorStore } from './vector/pinecone-client.js';
import type { Embedder } from './embeddings/ollama-embedder.js';

export type Runtime = {
  config: Config;
  store: DocumentStore;
  embedder: Embedder;
  vectorStore: VectorStore;
  orchestrator: Orchestrator;
};

export function createRuntime(config: Config): Runtime {
  const store = new DocumentStore(config.STORAGE_DB_PATH);
  const embedder = createOllamaEmbedder(config);
  const vectorStore = createPineconeStore(config);

  return {
    config,
    store,
    embedder,
    vectorStore,
    orchestrator: createOrchestrator(config, store, vectorStore, embedder)
  };
}

export function closeRuntime(runtime: Runtime): void {
  runtime.store.close();
}
