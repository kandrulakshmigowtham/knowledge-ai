import * as statsRepository from '../repositories/stats.repository.js';

export async function getStats(req, res) {
  res.json({ data: await statsRepository.getStats() });
}
