import { describe, it, expect, vi } from 'vitest';
import {
  createEmbeddingService,
  EmbeddingDimensionError,
  DOCUMENT_PREFIX,
  QUERY_PREFIX,
} from '../src/services/embedding.service.js';
import { OllamaError } from '../src/clients/ollama.client.js';

// A fake model: every text becomes a vector of `dimensions` numbers whose first value is the
// length of the text, so tests can see which text produced which vector.
function fakeClient(dimensions = 4) {
  return {
    embed: vi.fn(async (_model, texts) => texts.map((t) => [t.length, ...new Array(dimensions - 1).fill(0.5)])),
  };
}

function serviceWith(client, overrides = {}) {
  return createEmbeddingService({
    client,
    model: 'nomic-embed-text',
    dimensions: 4,
    batchSize: 3,
    timeoutMs: 1234,
    ...overrides,
  });
}

describe('embedDocuments', () => {
  it('adds the document prefix and uses the configured model and timeout', async () => {
    const client = fakeClient();

    await serviceWith(client).embedDocuments(['hello']);

    expect(client.embed).toHaveBeenCalledWith('nomic-embed-text', [`${DOCUMENT_PREFIX}hello`], {
      timeout: 1234,
    });
  });

  it('returns one vector per text, in order', async () => {
    const texts = ['a', 'bb', 'ccc'];

    const vectors = await serviceWith(fakeClient()).embedDocuments(texts);

    expect(vectors.map((v) => v[0])).toEqual(texts.map((t) => (DOCUMENT_PREFIX + t).length));
  });

  it('sends long lists in batches and keeps the order across batches', async () => {
    const client = fakeClient();
    const texts = Array.from({ length: 8 }, (_, i) => 'x'.repeat(i + 1));

    const vectors = await serviceWith(client).embedDocuments(texts);

    expect(client.embed).toHaveBeenCalledTimes(3); // 3 + 3 + 2
    expect(client.embed.mock.calls.map((call) => call[1].length)).toEqual([3, 3, 2]);
    expect(vectors).toHaveLength(8);
    expect(vectors.map((v) => v[0])).toEqual(texts.map((t) => (DOCUMENT_PREFIX + t).length));
  });

  it('does not call the model for an empty list', async () => {
    const client = fakeClient();
    expect(await serviceWith(client).embedDocuments([])).toEqual([]);
    expect(client.embed).not.toHaveBeenCalled();
  });

  it('fails clearly when the model returns the wrong vector size', async () => {
    const client = { embed: vi.fn(async (_m, texts) => texts.map(() => [1, 2, 3])) };

    const error = await serviceWith(client).embedDocuments(['x']).catch((err) => err);

    expect(error).toBeInstanceOf(EmbeddingDimensionError);
    expect(error.actual).toBe(3);
    expect(error.expected).toBe(4);
  });

  it('stops after the first bad batch instead of calling the model for the rest', async () => {
    const client = { embed: vi.fn(async (_m, texts) => texts.map(() => [1, 2, 3])) };

    await serviceWith(client).embedDocuments(Array.from({ length: 9 }, () => 'x')).catch(() => {});

    expect(client.embed).toHaveBeenCalledTimes(1);
  });

  it('passes Ollama errors through unchanged', async () => {
    const down = new OllamaError('OLLAMA_UNAVAILABLE', 'not reachable');
    const client = { embed: vi.fn().mockRejectedValue(down) };

    await expect(serviceWith(client).embedDocuments(['x'])).rejects.toBe(down);
  });
});

describe('embedQuery', () => {
  it('adds the query prefix and returns a single vector', async () => {
    const client = fakeClient();

    const vector = await serviceWith(client).embedQuery('what is RAG?');

    expect(client.embed.mock.calls[0][1]).toEqual([`${QUERY_PREFIX}what is RAG?`]);
    expect(vector).toHaveLength(4);
    expect(vector[0]).toBe((QUERY_PREFIX + 'what is RAG?').length);
  });

  it('checks the vector size too', async () => {
    const client = { embed: vi.fn(async () => [[1, 2]]) };

    await expect(serviceWith(client).embedQuery('q')).rejects.toBeInstanceOf(EmbeddingDimensionError);
  });
});

describe('prefixes', () => {
  it('uses the prefixes nomic-embed-text was trained with', () => {
    expect(DOCUMENT_PREFIX).toBe('search_document: ');
    expect(QUERY_PREFIX).toBe('search_query: ');
  });
});
