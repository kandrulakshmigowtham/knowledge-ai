import { env } from '../config/env.js';
import { createOllamaClient } from '../clients/ollama.client.js';

// Generates text with the local chat model.
export function createChatService({ client, model, timeoutMs }) {
  return {
    model,

    // messages: [{ role, content }]. Returns the reply text.
    // Low temperature keeps the answer close to the sources instead of inventive.
    // num_ctx is set explicitly so five chunks plus the question always fit.
    complete: (messages, { signal } = {}) =>
      client.chat(model, messages, {
        timeout: timeoutMs,
        signal,
        options: { temperature: 0.1, num_ctx: 4096, num_predict: 600 },
      }),
  };
}

export const chatService = createChatService({
  client: createOllamaClient({ baseUrl: env.OLLAMA_BASE_URL }),
  model: env.OLLAMA_CHAT_MODEL,
  timeoutMs: env.OLLAMA_CHAT_TIMEOUT_MS,
});
