import { env } from '../config/env.js';
import { searchKnowledge } from '../services/search.service.js';

export async function search(req, res) {
  const { query, limit } = req.validated.body;
  const results = await searchKnowledge(query, { limit });

  res.json({
    data: results,
    meta: { query, limit, minScore: env.SEARCH_MIN_SCORE, count: results.length },
  });
}
