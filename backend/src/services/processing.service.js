import * as itemsRepository from '../repositories/knowledgeItems.repository.js';
import { JobError } from '../utils/JobError.js';

// The work done for one saved item, run by the background worker.
// Throw a JobError (retryable: false) for problems that retrying cannot fix; any other
// error is treated as temporary and retried.
//
// Later stages add the steps that make an item searchable:
//   Stage 8: split the content into chunks
//   Stage 10: create an embedding for each chunk and store the vectors
export async function processItem(itemId) {
  const item = await itemsRepository.getItemById(itemId);

  if (!item) {
    throw new JobError('The item no longer exists', { retryable: false });
  }
  if (!item.originalContent || item.originalContent.trim() === '') {
    throw new JobError('The item has no content to process', { retryable: false });
  }
}
