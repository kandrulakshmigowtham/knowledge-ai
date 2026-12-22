import * as itemsRepository from '../repositories/knowledgeItems.repository.js';
import { AppError } from '../utils/AppError.js';
import { countWords, deriveTitle } from '../utils/text.js';

async function ingestNote({ title, content }) {
  return itemsRepository.createItem({
    title: title || deriveTitle(content),
    sourceType: 'note',
    originalContent: content,
    sourceUrl: null,
    metadata: { charCount: content.length, wordCount: countWords(content) },
  });
}

// `input` has already been validated and normalized by the ingest validator.
export async function ingest(input) {
  if (input.type === 'note') return ingestNote(input);

  throw new AppError(501, 'NOT_IMPLEMENTED', 'URL ingestion is not available yet');
}
