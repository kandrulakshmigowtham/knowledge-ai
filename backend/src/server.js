import { env } from './config/env.js';
import { logger } from './utils/logger.js';
import { createApp } from './app.js';
import pool from './database/pool.js';

const app = createApp();

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, `Backend listening on http://localhost:${env.PORT}`);
});

let shuttingDown = false;

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down');

  // Stop accepting connections, let in-flight requests finish, then close the database pool.
  server.close(async () => {
    try {
      await pool.end();
    } catch (err) {
      logger.error({ err }, 'Error while closing the database pool');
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
