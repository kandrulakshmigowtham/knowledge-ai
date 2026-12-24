import { env } from '../config/env.js';
import { limits } from '../config/limits.js';
import { createOllamaClient } from '../clients/ollama.client.js';

// nomic-embed-text is trained with a short task prefix in front of every text. Using it
// ("search_document: " for stored text, "search_query: " for questions) puts documents and
// questions in the same space and gives noticeably better matches. The prefix is only added
// when embedding: the stored chunk text stays exactly as written.
export const DOCUMENT_PREFIX = 'search_document: ';
export const QUERY_PREFIX = 'search_query: ';

// The model returned vectors of a different size than the database column expects.
// A configuration problem, not a temporary one, so retrying will not help.
export class EmbeddingDimensionError extends Error {
  constructor(actual, expected) {
    super(`The embedding model returned ${actual} numbers per vector, expected ${expected}`);
    this.name = 'EmbeddingDimensionError';
    this.actual = actual;
    this.expected = expected;
  }
}

export function createEmbeddingService({ client, model, dimensions, batchSize, timeoutMs }) {
  async function embed(texts, prefix) {
    const vectors = [];
    for (let start = 0; start < texts.length; start += batchSize) {
      const batch = texts.slice(start, start + batchSize).map((text) => prefix + text);
      const result = await client.embed(model, batch, { timeout: timeoutMs });

      for (const vector of result) {
        if (vector.length !== dimensions) throw new EmbeddingDimensionError(vector.length, dimensions);
      }
      vectors.push(...result);
    }
    return vectors;
  }

  return {
    model,
    dimensions,

    // One vector per text, in the same order. Long lists are sent in batches.
    embedDocuments: (texts) => embed(texts, DOCUMENT_PREFIX),

    embedQuery: async (text) => (await embed([text], QUERY_PREFIX))[0],
  };
}

export const embeddingService = createEmbeddingService({
  client: createOllamaClient({ baseUrl: env.OLLAMA_BASE_URL }),
  model: env.OLLAMA_EMBEDDING_MODEL,
  dimensions: env.EMBEDDING_DIMENSIONS,
  batchSize: limits.embeddingBatchSize,
  timeoutMs: env.OLLAMA_EMBED_TIMEOUT_MS,
});
