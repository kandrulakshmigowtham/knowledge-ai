import { AppError } from '../utils/AppError.js';

// An Ollama problem, with a message that is safe to show to API clients.
// Codes: OLLAMA_UNAVAILABLE, OLLAMA_TIMEOUT, OLLAMA_MODEL_MISSING, OLLAMA_BAD_RESPONSE,
// OLLAMA_CANCELLED (the caller gave up, for example the browser closed the request).
export class OllamaError extends AppError {
  constructor(code, message) {
    super(503, code, message);
    this.name = 'OllamaError';
  }
}

// Ollama lists "nomic-embed-text:latest" for a model pulled as "nomic-embed-text".
export function hasModel(installedNames, wanted) {
  const target = wanted.includes(':') ? wanted : `${wanted}:latest`;
  return installedNames.some((name) => name === target);
}

// Small client for the local Ollama HTTP API. `fetchImpl` can be replaced in tests.
export function createOllamaClient({ baseUrl, fetchImpl = fetch, timeoutMs = 60000 }) {
  const root = baseUrl.replace(/\/+$/, '');

  async function request(path, { method = 'GET', body, model, timeout = timeoutMs, signal } = {}) {
    let response;
    const timeoutSignal = AbortSignal.timeout(timeout);
    try {
      response = await fetchImpl(`${root}${path}`, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        // Closing the connection is what tells Ollama to stop generating.
        signal: signal ? AbortSignal.any([timeoutSignal, signal]) : timeoutSignal,
      });
    } catch (err) {
      if (signal?.aborted) {
        throw new OllamaError('OLLAMA_CANCELLED', 'The request was cancelled.');
      }
      if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
        throw new OllamaError(
          'OLLAMA_TIMEOUT',
          'The local AI model took too long to respond. Please try again.'
        );
      }
      throw new OllamaError(
        'OLLAMA_UNAVAILABLE',
        'The local AI service (Ollama) is not reachable. Make sure Ollama is running.'
      );
    }

    if (response.status === 404 && model) {
      throw new OllamaError(
        'OLLAMA_MODEL_MISSING',
        `The AI model "${model}" is not installed. Install it with: ollama pull ${model}`
      );
    }
    if (!response.ok) {
      throw new OllamaError(
        'OLLAMA_BAD_RESPONSE',
        `The local AI service returned an error (HTTP ${response.status}).`
      );
    }

    try {
      return await response.json();
    } catch {
      throw new OllamaError('OLLAMA_BAD_RESPONSE', 'The local AI service sent an unreadable response.');
    }
  }

  return {
    async getVersion() {
      const data = await request('/api/version');
      return typeof data?.version === 'string' ? data.version : null;
    },

    // Names of the installed models, e.g. ["llama3.2:3b", "nomic-embed-text:latest"].
    async listModels() {
      const data = await request('/api/tags');
      if (!Array.isArray(data?.models)) {
        throw new OllamaError('OLLAMA_BAD_RESPONSE', 'The local AI service sent an unexpected response.');
      }
      return data.models.map((m) => m.name).filter((name) => typeof name === 'string');
    },

    // One embedding vector per input text, in the same order.
    async embed(model, inputs, { timeout } = {}) {
      const list = Array.isArray(inputs) ? inputs : [inputs];
      const data = await request('/api/embed', {
        method: 'POST',
        body: { model, input: list },
        model,
        timeout,
      });

      const vectors = data?.embeddings;
      const valid =
        Array.isArray(vectors) &&
        vectors.length === list.length &&
        vectors.every(
          (v) => Array.isArray(v) && v.length > 0 && v.every((n) => typeof n === 'number')
        );
      if (!valid) {
        throw new OllamaError('OLLAMA_BAD_RESPONSE', 'The local AI service sent invalid embeddings.');
      }
      return vectors;
    },

    // messages: [{ role: 'system' | 'user' | 'assistant', content }]. Returns the reply text.
    async chat(model, messages, { timeout, options, signal } = {}) {
      const data = await request('/api/chat', {
        method: 'POST',
        body: { model, messages, stream: false, ...(options ? { options } : {}) },
        model,
        timeout,
        signal,
      });

      const content = data?.message?.content;
      if (typeof content !== 'string') {
        throw new OllamaError('OLLAMA_BAD_RESPONSE', 'The local AI service sent an invalid reply.');
      }
      return content;
    },
  };
}
