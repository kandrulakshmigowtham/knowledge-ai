// Queues completed items for (re)processing: npm run reindex   or   npm run reindex -- --all
//
//   npm run reindex             items without chunks or vectors (e.g. saved before embeddings)
//   npm run reindex -- --all    every completed item (after changing model or chunk size)
//
// The jobs are picked up by the running backend's worker, so start the backend (npm run dev)
// to process them.
import { env } from '../src/config/env.js';
import pool from '../src/database/pool.js';
import { enqueueReindexJobs } from '../src/repositories/ingestionJobs.repository.js';

const all = process.argv.includes('--all');

try {
  const queued = await enqueueReindexJobs({ all, maxAttempts: env.JOB_MAX_ATTEMPTS });
  console.log(
    queued === 0
      ? 'Nothing to do: no items need processing.'
      : `Queued ${queued} item(s) for processing. Make sure the backend is running (npm run dev).`
  );
} catch (err) {
  console.error(`Could not queue items: ${err.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
