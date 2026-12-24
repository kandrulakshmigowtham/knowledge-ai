import { env } from '../config/env.js';
import { createOllamaClient, hasModel } from '../clients/ollama.client.js';

// Is the local AI ready to use? Used by the dashboard.
//   ready          Ollama is running and both models are installed
//   models_missing Ollama is running but a model has not been pulled
//   unavailable    Ollama is not reachable
// Never throws: this is a status report, so being down is a normal answer.
export function createAiHealthService({ client, embeddingModel, chatModel }) {
  return {
    async check() {
      let installed;
      try {
        installed = await client.listModels();
      } catch {
        return {
          status: 'unavailable',
          models: {
            embedding: { name: embeddingModel, installed: false },
            chat: { name: chatModel, installed: false },
          },
        };
      }

      const embedding = { name: embeddingModel, installed: hasModel(installed, embeddingModel) };
      const chat = { name: chatModel, installed: hasModel(installed, chatModel) };

      return {
        status: embedding.installed && chat.installed ? 'ready' : 'models_missing',
        models: { embedding, chat },
      };
    },
  };
}

export const aiHealthService = createAiHealthService({
  client: createOllamaClient({ baseUrl: env.OLLAMA_BASE_URL, timeoutMs: 3000 }),
  embeddingModel: env.OLLAMA_EMBEDDING_MODEL,
  chatModel: env.OLLAMA_CHAT_MODEL,
});
