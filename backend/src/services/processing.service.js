import { limits } from '../config/limits.js';
import * as itemsRepository from '../repositories/knowledgeItems.repository.js';
import * as chunksRepository from '../repositories/knowledgeChunks.repository.js';
import { embeddingService, EmbeddingDimensionError } from './embedding.service.js';
import { OllamaError } from '../clients/ollama.client.js';
import { chunkText } from '../utils/chunker.js';
import { JobError } from '../utils/JobError.js';

const FOREIGN_KEY_VIOLATION = '23503';

// The work done for one saved item, run by the background worker:
//   1. split the content into chunks                      (Stage 8)
//   2. create an embedding (vector) for every chunk       (Stage 10)
//   3. replace the item's stored chunks with the new ones, in one transaction
//
// Throw a JobError (retryable: false) for problems that retrying cannot fix. Any other error,
// such as Ollama being unreachable or a database hiccup, is treated as temporary and retried.
//
// Embedding happens BEFORE anything is written, so a failure leaves the item's previous
// chunks untouched. Running this twice for the same item is safe.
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

  let vectors;
  try {
    vectors = await embeddingService.embedDocuments(chunks.map((chunk) => chunk.text));
  } catch (err) {
    if (err instanceof EmbeddingDimensionError) {
      throw new JobError(
        'The embedding model returns vectors of a different size than the database expects. Check OLLAMA_EMBEDDING_MODEL and EMBEDDING_DIMENSIONS.',
        { retryable: false }
      );
    }
    if (err instanceof OllamaError && err.code === 'OLLAMA_MODEL_MISSING') {
      throw new JobError(err.message, { retryable: false });
    }
    throw err; // Ollama unreachable, timeout, ...: temporary, so the job is retried
  }

  try {
    const stored = await chunksRepository.replaceChunks(
      itemId,
      chunks.map((chunk, i) => ({ ...chunk, embedding: vectors[i] }))
    );
    return { chunkCount: stored };
  } catch (err) {
    // The item was deleted while it was being embedded.
    if (err?.code === FOREIGN_KEY_VIOLATION) {
      throw new JobError('The item no longer exists', { retryable: false });
    }
    throw err;
  }
}
