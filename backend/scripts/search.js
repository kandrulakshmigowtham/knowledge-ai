// Tries a search from the command line and shows the score of every candidate, including the
// ones below the relevance threshold:   npm run search -- "your question" [--limit 8]
// Use it to see how well questions match your saved content and to tune SEARCH_MIN_SCORE.
import { env } from '../src/config/env.js';
import pool from '../src/database/pool.js';
import { searchKnowledge } from '../src/services/search.service.js';
import { parseSearchArgs } from './searchArgs.js';

let parsed;
try {
  parsed = parseSearchArgs(process.argv.slice(2));
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
const { query, limit } = parsed;

try {
  const matches = await searchKnowledge(query, { limit, includeBelowThreshold: true });

  console.log(`Question: ${query}`);
  console.log(`Relevance threshold (SEARCH_MIN_SCORE): ${env.SEARCH_MIN_SCORE}\n`);

  if (matches.length === 0) {
    console.log('No saved chunks have vectors yet. Save something and wait for it to complete.');
  }
  for (const match of matches) {
    const mark = match.score >= env.SEARCH_MIN_SCORE ? 'RELEVANT' : 'below   ';
    const preview = match.text.replace(/\s+/g, ' ').slice(0, 90);
    console.log(`${match.score.toFixed(3)}  ${mark}  ${match.title.slice(0, 28).padEnd(28)} #${String(match.chunkIndex).padEnd(3)} ${preview}`);
  }
} catch (err) {
  console.error(`Search failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
