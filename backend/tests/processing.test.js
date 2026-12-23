import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/repositories/knowledgeItems.repository.js', () => ({
  getItemById: vi.fn(),
}));

import * as repo from '../src/repositories/knowledgeItems.repository.js';
import { processItem } from '../src/services/processing.service.js';
import { JobError } from '../src/utils/JobError.js';

describe('processItem', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('accepts an item that has content', async () => {
    repo.getItemById.mockResolvedValue({ id: 'i1', originalContent: 'Some saved text' });

    await expect(processItem('i1')).resolves.toBeUndefined();
    expect(repo.getItemById).toHaveBeenCalledWith('i1');
  });

  it('fails without retrying when the item no longer exists', async () => {
    repo.getItemById.mockResolvedValue(null);

    const error = await processItem('gone').catch((err) => err);

    expect(error).toBeInstanceOf(JobError);
    expect(error.retryable).toBe(false);
  });

  it.each([
    ['null', null],
    ['empty', ''],
    ['whitespace-only', '  \n '],
  ])('fails without retrying when the content is %s', async (_name, originalContent) => {
    repo.getItemById.mockResolvedValue({ id: 'i1', originalContent });

    const error = await processItem('i1').catch((err) => err);

    expect(error).toBeInstanceOf(JobError);
    expect(error.retryable).toBe(false);
    expect(error.message).toBe('The item has no content to process');
  });

  it('lets database errors through so the job is retried', async () => {
    repo.getItemById.mockRejectedValue(new Error('connection reset'));

    const error = await processItem('i1').catch((err) => err);

    expect(error).not.toBeInstanceOf(JobError);
  });
});
