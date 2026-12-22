import pg from 'pg';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

const { Pool } = pg;

const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

// An idle client erroring (for example, the database restarting) must not crash the process.
pool.on('error', (err) => {
  logger.error({ err }, 'Unexpected error on idle database client');
});

export default pool;
