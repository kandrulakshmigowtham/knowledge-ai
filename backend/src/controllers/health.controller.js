import * as healthRepository from '../repositories/health.repository.js';

export async function getHealth(req, res) {
  const timestamp = new Date().toISOString();

  try {
    await healthRepository.ping();
    res.json({ data: { status: 'ok', database: 'up', timestamp } });
  } catch (err) {
    req.log.error({ err }, 'Health check failed: database unreachable');
    res.status(503).json({ data: { status: 'degraded', database: 'down', timestamp } });
  }
}
