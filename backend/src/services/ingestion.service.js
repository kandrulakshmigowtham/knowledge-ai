import * as itemsRepository from '../repositories/knowledgeItems.repository.js';
import { AppError } from '../utils/AppError.js';
import { parseAndValidateUrl } from '../utils/ssrf.js';
import { countWords, deriveTitle } from '../utils/text.js';
import { extractContent } from './contentExtractor.service.js';
import { fetchPage } from './urlFetcher.service.js';

async function ingestNote({ title, content }) {
  return itemsRepository.createItem({
    title: title || deriveTitle(content),
    sourceType: 'note',
    originalContent: content,
    sourceUrl: null,
    metadata: { charCount: content.length, wordCount: countWords(content) },
  });
}

function duplicateUrlError(existingItemId) {
  return new AppError(409, 'DUPLICATE_URL', 'This URL has already been saved', { existingItemId });
}

async function ingestUrl({ url, title }) {
  const parsed = parseAndValidateUrl(url);
  const sourceUrl = parsed.href;

  const existing = await itemsRepository.findItemBySourceUrl(sourceUrl);
  if (existing) throw duplicateUrlError(existing.id);

  const page = await fetchPage(sourceUrl);
  const extracted = extractContent({
    body: page.body,
    contentType: page.contentType,
    url: page.finalUrl,
  });

  try {
    return await itemsRepository.createItem({
      title: title || extracted.title,
      sourceType: 'url',
      originalContent: extracted.text,
      sourceUrl,
      metadata: {
        finalUrl: page.finalUrl,
        httpStatus: page.status,
        contentType: page.contentType,
        fetchedAt: new Date().toISOString(),
        charCount: extracted.text.length,
        wordCount: countWords(extracted.text),
        truncated: extracted.truncated,
        ...extracted.metadata,
      },
    });
  } catch (err) {
    // The unique index on source_url caught a duplicate saved by a concurrent request.
    if (err?.code === '23505') throw duplicateUrlError(undefined);
    throw err;
  }
}

// `input` has already been validated and normalized by the ingest validator.
export async function ingest(input) {
  if (input.type === 'note') return ingestNote(input);
  return ingestUrl(input);
}
