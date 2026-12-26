import { env } from '../config/env.js';
import { limits } from '../config/limits.js';
import { logger } from '../utils/logger.js';
import {
  NOT_ENOUGH_MESSAGE,
  buildMessages,
  extractCitations,
  isNotEnoughInformation,
} from '../utils/prompt.js';
import { searchKnowledge } from './search.service.js';
import { chatService } from './chat.service.js';

const notEnough = () => ({ answer: NOT_ENOUGH_MESSAGE, answered: false, sources: [] });

// Answers a question from the saved knowledge (retrieval-augmented generation):
//   1. find the chunks closest in meaning to the question (only relevant ones are kept)
//   2. if none are relevant, say so WITHOUT asking the model, which would only invent an answer
//   3. otherwise ask the model to answer from those chunks only, citing them as [1], [2], ...
//   4. return the answer with the sources it was based on; `cited` marks the ones it used
// `signal` stops the model call when the person gives up on the question.
export async function answerQuestion(question, { limit = limits.queryContextChunks, signal } = {}) {
  const startedAt = Date.now();
  const matches = await searchKnowledge(question, { limit });

  if (matches.length === 0) {
    logger.info({ retrieved: 0, answered: false, ms: Date.now() - startedAt }, 'Question had no relevant sources');
    return notEnough();
  }

  const reply = await chatService.complete(buildMessages(question, matches), { signal });

  if (isNotEnoughInformation(reply)) {
    logger.info({ retrieved: matches.length, answered: false, ms: Date.now() - startedAt }, 'Model found no answer in the sources');
    return notEnough();
  }

  const { answer, cited } = extractCitations(reply.trim(), matches.length);
  if (answer === '') return notEnough();

  logger.info(
    { retrieved: matches.length, cited: cited.length, answered: true, ms: Date.now() - startedAt },
    'Question answered'
  );

  return {
    answer,
    answered: true,
    sources: matches.map((match, i) => ({
      number: i + 1,
      cited: cited.includes(i + 1),
      itemId: match.itemId,
      title: match.title,
      sourceType: match.sourceType,
      sourceUrl: match.sourceUrl,
      chunkIndex: match.chunkIndex,
      snippet: match.text,
      score: match.score,
    })),
  };
}

export const queryModel = () => chatService.model;
export const queryMinScore = () => env.SEARCH_MIN_SCORE;
