import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/repositories/knowledgeItems.repository.js', () => ({ getItemById: vi.fn() }));
vi.mock('../src/repositories/knowledgeChunks.repository.js', () => ({ replaceChunks: vi.fn() }));
vi.mock('../src/services/embedding.service.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, embeddingService: { embedDocuments: vi.fn() } };
});

import * as items from '../src/repositories/knowledgeItems.repository.js';
import * as chunks from '../src/repositories/knowledgeChunks.repository.js';
import { embeddingService, EmbeddingDimensionError } from '../src/services/embedding.service.js';
import { OllamaError } from '../src/clients/ollama.client.js';
import { processItem } from '../src/services/processing.service.js';
import { JobError } from '../src/utils/JobError.js';
import { limits } from '../src/config/limits.js';

// One fake vector per text, so each chunk can be matched with "its" vector.
const fakeVectors = (texts) => texts.map((t) => [t.length, 0.5]);

describe('processItem', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    embeddingService.embedDocuments.mockImplementation(async (texts) => fakeVectors(texts));
    chunks.replaceChunks.mockImplementation(async (_id, list) => list.length);
  });

  it('chunks the content, embeds every chunk and stores them together', async () => {
    items.getItemById.mockResolvedValue({ id: 'i1', originalContent: 'Some saved text' });

    const result = await processItem('i1');

    expect(items.getItemById).toHaveBeenCalledWith('i1');
    expect(embeddingService.embedDocuments).toHaveBeenCalledWith(['Some saved text']);
    expect(chunks.replaceChunks).toHaveBeenCalledWith('i1', [
      { index: 0, text: 'Some saved text', embedding: [15, 0.5] },
    ]);
    expect(result).toEqual({ chunkCount: 1 });
  });

  it('matches each chunk with its own vector for long content', async () => {
    const content = Array.from({ length: 400 }, (_, i) => `Sentence ${i} is about something.`).join(' ');
    items.getItemById.mockResolvedValue({ id: 'i1', originalContent: content });

    const result = await processItem('i1');

    const [, stored] = chunks.replaceChunks.mock.calls[0];
    expect(stored.length).toBeGreaterThan(5);
    expect(result.chunkCount).toBe(stored.length);
    for (const chunk of stored) {
      expect(chunk.text.length).toBeLessThanOrEqual(limits.chunkSize);
      expect(chunk.embedding).toEqual([chunk.text.length, 0.5]);
    }
  });

  it('fails without retrying when the item no longer exists', async () => {
    items.getItemById.mockResolvedValue(null);

    const error = await processItem('gone').catch((err) => err);

    expect(error).toBeInstanceOf(JobError);
    expect(error.retryable).toBe(false);
    expect(embeddingService.embedDocuments).not.toHaveBeenCalled();
  });

  it.each([
    ['null', null],
    ['empty', ''],
    ['whitespace-only', '  \n '],
  ])('fails without retrying when the content is %s', async (_name, originalContent) => {
    items.getItemById.mockResolvedValue({ id: 'i1', originalContent });

    const error = await processItem('i1').catch((err) => err);

    expect(error).toBeInstanceOf(JobError);
    expect(error.retryable).toBe(false);
    expect(error.message).toBe('The item has no content to process');
    expect(embeddingService.embedDocuments).not.toHaveBeenCalled();
    expect(chunks.replaceChunks).not.toHaveBeenCalled();
  });

  it('lets database errors through so the job is retried', async () => {
    items.getItemById.mockRejectedValue(new Error('connection reset'));

    const error = await processItem('i1').catch((err) => err);

    expect(error).not.toBeInstanceOf(JobError);
  });
});

describe('processItem: when embedding fails', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    items.getItemById.mockResolvedValue({ id: 'i1', originalContent: 'Some saved text' });
    chunks.replaceChunks.mockImplementation(async (_id, list) => list.length);
  });

  it('keeps the old chunks: nothing is written', async () => {
    embeddingService.embedDocuments.mockRejectedValue(new OllamaError('OLLAMA_UNAVAILABLE', 'down'));

    await processItem('i1').catch(() => {});

    expect(chunks.replaceChunks).not.toHaveBeenCalled();
  });

  it.each([
    ['Ollama is not reachable', new OllamaError('OLLAMA_UNAVAILABLE', 'Ollama is not running')],
    ['the model is too slow', new OllamaError('OLLAMA_TIMEOUT', 'too slow')],
    ['Ollama sends a bad response', new OllamaError('OLLAMA_BAD_RESPONSE', 'bad')],
  ])('retries later when %s', async (_name, error) => {
    embeddingService.embedDocuments.mockRejectedValue(error);

    const thrown = await processItem('i1').catch((err) => err);

    expect(thrown).toBe(error);
    expect(thrown).not.toBeInstanceOf(JobError); // so the worker retries it
  });

  it('does not retry when the embedding model is not installed, and says how to fix it', async () => {
    embeddingService.embedDocuments.mockRejectedValue(
      new OllamaError('OLLAMA_MODEL_MISSING', 'The AI model "nomic-embed-text" is not installed. Install it with: ollama pull nomic-embed-text')
    );

    const thrown = await processItem('i1').catch((err) => err);

    expect(thrown).toBeInstanceOf(JobError);
    expect(thrown.retryable).toBe(false);
    expect(thrown.message).toContain('ollama pull nomic-embed-text');
  });

  it('does not retry when the vector size is wrong', async () => {
    embeddingService.embedDocuments.mockRejectedValue(new EmbeddingDimensionError(384, 768));

    const thrown = await processItem('i1').catch((err) => err);

    expect(thrown).toBeInstanceOf(JobError);
    expect(thrown.retryable).toBe(false);
    expect(thrown.message).toContain('EMBEDDING_DIMENSIONS');
  });
});

describe('processItem: when storing fails', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    items.getItemById.mockResolvedValue({ id: 'i1', originalContent: 'Some saved text' });
    embeddingService.embedDocuments.mockImplementation(async (texts) => fakeVectors(texts));
  });

  it('retries later after a temporary database error', async () => {
    chunks.replaceChunks.mockRejectedValue(new Error('deadlock detected'));

    const error = await processItem('i1').catch((err) => err);

    expect(error).not.toBeInstanceOf(JobError);
    expect(error.message).toBe('deadlock detected');
  });

  it('does not retry when the item was deleted while it was being embedded', async () => {
    chunks.replaceChunks.mockRejectedValue(Object.assign(new Error('fk violation'), { code: '23503' }));

    const error = await processItem('i1').catch((err) => err);

    expect(error).toBeInstanceOf(JobError);
    expect(error.retryable).toBe(false);
    expect(error.message).toBe('The item no longer exists');
  });
});
