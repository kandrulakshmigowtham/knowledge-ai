import { env } from '../config/env.js';
import { limits } from '../config/limits.js';
import * as chunksRepository from '../repositories/knowledgeChunks.repository.js';
import { embeddingService } from './embedding.service.js';

const roundScore = (value) => Math.round(Math.min(1, Math.max(-1, Number(value))) * 10000) / 10000;

function toMatch(row) {
  return {
    chunkId: row.chunk_id,
    itemId: row.item_id,
    title: row.title,
    sourceType: row.source_type,
    sourceUrl: row.source_url,
    chunkIndex: row.chunk_index,
    text: row.chunk_text,
    score: roundScore(row.score),
  };
}

// Finds the saved chunks closest in meaning to the question, best first.
//
// Only chunks with a score of at least `minScore` are returned: below that the closest chunks
// are just the least unrelated ones, and handing them to the answer step would invite the
// model to build an answer from text that has nothing to do with the question.
// Set includeBelowThreshold to see the weaker matches too (used to tune the threshold).
export async function searchKnowledge(
  query,
  {
    limit = limits.searchDefaultLimit,
    minScore = env.SEARCH_MIN_SCORE,
    includeBelowThreshold = false,
  } = {}
) {
  const queryVector = await embeddingService.embedQuery(query);
  const rows = await chunksRepository.searchSimilar(queryVector, limit);
  const matches = rows.map(toMatch);

  return includeBelowThreshold ? matches : matches.filter((match) => match.score >= minScore);
}
