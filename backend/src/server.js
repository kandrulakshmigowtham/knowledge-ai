import { env } from './config/env.js';
import { logger } from './utils/logger.js';
import { createApp } from './app.js';
import pool from './database/pool.js';
import * as ingestionJobs from './repositories/ingestionJobs.repository.js';
import { processItem } from './services/processing.service.js';
import { createIngestionWorker } from './worker/ingestionWorker.js';

const app = createApp();

const worker = createIngestionWorker({
  jobs: ingestionJobs,
  processItem,
  logger,
  settings: {
    pollIntervalMs: env.WORKER_POLL_INTERVAL_MS,
    retryBaseSeconds: env.JOB_RETRY_BASE_SECONDS,
    lockTimeoutSeconds: env.JOB_LOCK_TIMEOUT_SECONDS,
  },
});

const server = app.listen(env.PORT, env.HOST, () => {
  logger.info({ host: env.HOST, port: env.PORT, env: env.NODE_ENV }, `Backend listening on http://${env.HOST}:${env.PORT}`);
});

if (env.WORKER_ENABLED) {
  worker.start().catch((err) => logger.error({ err }, 'The ingestion worker failed to start'));
} else {
  logger.warn('WORKER_ENABLED is false: saved items will stay pending');
}

let shuttingDown = false;

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down');

  // Stop accepting connections and let in-flight requests finish. Then wait for the job in
  // progress, and only then close the database pool.
  server.close(async () => {
    try {
      await worker.stop();
      await pool.end();
    } catch (err) {
      logger.error({ err }, 'Error during shutdown');
    }
    process.exit(0);
  });

  // Safety net if something keeps the server open.
  setTimeout(() => {
    logger.error('Forced shutdown after timeout');
    process.exit(1);
  }, 10000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason }, 'Unhandled promise rejection');
});

process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception');
  process.exit(1);
});
