import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/repositories/knowledgeItems.repository.js', () => ({
  getItemById: vi.fn(),
}));
vi.mock('../src/repositories/knowledgeChunks.repository.js', () => ({
  replaceChunks: vi.fn(),
}));

import * as items from '../src/repositories/knowledgeItems.repository.js';
import * as chunks from '../src/repositories/knowledgeChunks.repository.js';
import { processItem } from '../src/services/processing.service.js';
import { JobError } from '../src/utils/JobError.js';
import { limits } from '../src/config/limits.js';

describe('processItem', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    chunks.replaceChunks.mockImplementation(async (_id, list) => list.length);
  });

  it('splits the content into chunks and stores them', async () => {
    items.getItemById.mockResolvedValue({ id: 'i1', originalContent: 'Some saved text' });

    const result = await processItem('i1');

    expect(items.getItemById).toHaveBeenCalledWith('i1');
    expect(chunks.replaceChunks).toHaveBeenCalledWith('i1', [{ index: 0, text: 'Some saved text' }]);
    expect(result).toEqual({ chunkCount: 1 });
  });

  it('stores several chunks for long content, none over the size limit', async () => {
    const content = Array.from({ length: 400 }, (_, i) => `Sentence ${i} is about something.`).join(' ');
    items.getItemById.mockResolvedValue({ id: 'i1', originalContent: content });

    const result = await processItem('i1');

    const [, stored] = chunks.replaceChunks.mock.calls[0];
    expect(stored.length).toBeGreaterThan(5);
    expect(result.chunkCount).toBe(stored.length);
    for (const chunk of stored) expect(chunk.text.length).toBeLessThanOrEqual(limits.chunkSize);
  });

  it('fails without retrying when the item no longer exists', async () => {
    items.getItemById.mockResolvedValue(null);

    const error = await processItem('gone').catch((err) => err);

    expect(error).toBeInstanceOf(JobError);
    expect(error.retryable).toBe(false);
    expect(chunks.replaceChunks).not.toHaveBeenCalled();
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
    expect(chunks.replaceChunks).not.toHaveBeenCalled();
  });

  it('lets database errors through so the job is retried', async () => {
    items.getItemById.mockRejectedValue(new Error('connection reset'));

    const error = await processItem('i1').catch((err) => err);

    expect(error).not.toBeInstanceOf(JobError);
  });

  it('lets a failure to store chunks through so the job is retried', async () => {
    items.getItemById.mockResolvedValue({ id: 'i1', originalContent: 'Some saved text' });
    chunks.replaceChunks.mockRejectedValue(new Error('deadlock detected'));

    const error = await processItem('i1').catch((err) => err);

    expect(error).not.toBeInstanceOf(JobError);
    expect(error.message).toBe('deadlock detected');
  });
});
