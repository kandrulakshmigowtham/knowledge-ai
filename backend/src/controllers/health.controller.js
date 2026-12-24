import * as healthRepository from '../repositories/health.repository.js';
import { aiHealthService } from '../services/aiHealth.service.js';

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

// Whether the local AI (Ollama and its two models) is ready. Always answers 200: "not ready"
// is a result, not a failure of this endpoint.
export async function getAiHealth(req, res) {
  res.json({ data: { ...(await aiHealthService.check()), timestamp: new Date().toISOString() } });
}
