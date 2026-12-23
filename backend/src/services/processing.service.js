import { limits } from '../config/limits.js';
import * as itemsRepository from '../repositories/knowledgeItems.repository.js';
import * as chunksRepository from '../repositories/knowledgeChunks.repository.js';
import { chunkText } from '../utils/chunker.js';
import { JobError } from '../utils/JobError.js';

// The work done for one saved item, run by the background worker.
// Throw a JobError (retryable: false) for problems that retrying cannot fix; any other
// error is treated as temporary and retried.
//
//   Stage 8 (this file): split the content into chunks and store them.
//   Stage 10: create an embedding for each chunk and store the vectors.
//
// Running it twice for the same item is safe: the old chunks are replaced, not added to.
export async function processItem(itemId) {
  const item = await itemsRepository.getItemById(itemId);

  if (!item) {
    throw new JobError('The item no longer exists', { retryable: false });
  }
  if (!item.originalContent || item.originalContent.trim() === '') {
    throw new JobError('The item has no content to process', { retryable: false });
  }

  const chunks = chunkText(item.originalContent, {
    chunkSize: limits.chunkSize,
    overlap: limits.chunkOverlap,
  });
  if (chunks.length === 0) {
    throw new JobError('The item has no content to process', { retryable: false });
  }

  const stored = await chunksRepository.replaceChunks(itemId, chunks);
  return { chunkCount: stored };
}
