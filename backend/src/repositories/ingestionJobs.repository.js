import pool from '../database/pool.js';

function mapJob(row) {
  return {
    id: row.id,
    itemId: row.item_id,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
  };
}

// Runs fn(client) inside a transaction.
async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// Adds a pending job for an item. `client` lets callers do this inside their own transaction.
export async function enqueueJob(client, itemId, maxAttempts) {
  await client.query('INSERT INTO ingestion_jobs (item_id, max_attempts) VALUES ($1, $2)', [
    itemId,
    maxAttempts,
  ]);
}

// Takes the oldest job that is due and marks it, and its item, as processing.
// FOR UPDATE SKIP LOCKED means two workers can never claim the same job.
export async function claimNextJob() {
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE ingestion_jobs
          SET status = 'processing', locked_at = now(), attempts = attempts + 1
        WHERE id = (
          SELECT id FROM ingestion_jobs
           WHERE status = 'pending' AND run_after <= now()
           ORDER BY run_after, created_at
           LIMIT 1
           FOR UPDATE SKIP LOCKED
        )
        RETURNING id, item_id, attempts, max_attempts`
    );
    if (rows.length === 0) return null;

    await client.query("UPDATE knowledge_items SET status = 'processing' WHERE id = $1", [
      rows[0].item_id,
    ]);
    return mapJob(rows[0]);
  });
}

export async function completeJob(job) {
  await withTransaction(async (client) => {
    await client.query(
      "UPDATE ingestion_jobs SET status = 'completed', locked_at = NULL, last_error = NULL WHERE id = $1",
      [job.id]
    );
    await client.query(
      "UPDATE knowledge_items SET status = 'completed', error_message = NULL WHERE id = $1",
      [job.itemId]
    );
  });
}

// Puts the job back in the queue to run again after a delay. The item shows as pending
// again, with the reason, until the next attempt starts.
export async function rescheduleJob(job, { delaySeconds, userMessage, internalError }) {
  await withTransaction(async (client) => {
    await client.query(
      `UPDATE ingestion_jobs
          SET status = 'pending', locked_at = NULL, last_error = $2,
              run_after = now() + make_interval(secs => $3)
        WHERE id = $1`,
      [job.id, internalError, delaySeconds]
    );
    await client.query(
      "UPDATE knowledge_items SET status = 'pending', error_message = $2 WHERE id = $1",
      [job.itemId, userMessage]
    );
  });
}

export async function failJob(job, { userMessage, internalError }) {
  await withTransaction(async (client) => {
    await client.query(
      "UPDATE ingestion_jobs SET status = 'failed', locked_at = NULL, last_error = $2 WHERE id = $1",
      [job.id, internalError]
    );
    await client.query(
      "UPDATE knowledge_items SET status = 'failed', error_message = $2 WHERE id = $1",
      [job.itemId, userMessage]
    );
  });
}

// Jobs that have been 'processing' for longer than olderThanSeconds belong to a worker that
// stopped (crash, restart). Queue them again, or fail them if they have no attempts left.
// Returns how many jobs were recovered.
export async function recoverStaleJobs({ olderThanSeconds }) {
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE ingestion_jobs
          SET status = CASE WHEN attempts >= max_attempts THEN 'failed' ELSE 'pending' END,
              locked_at = NULL,
              run_after = now(),
              last_error = 'The worker stopped before finishing this job'
        WHERE status = 'processing'
          AND locked_at < now() - make_interval(secs => $1)
        RETURNING item_id, status`,
      [olderThanSeconds]
    );

    for (const row of rows) {
      const message =
        row.status === 'failed'
          ? 'Processing was interrupted too many times'
          : 'Processing was interrupted and will be retried';
      await client.query('UPDATE knowledge_items SET status = $2, error_message = $3 WHERE id = $1', [
        row.item_id,
        row.status,
        message,
      ]);
    }
    return rows.length;
  });
}

// Queues completed items for another round of processing, to (re)create their chunks and
// embeddings. By default only items that need it: no chunks yet, or a chunk without a vector
// (for example items saved before embeddings existed). With all = true, every completed item
// is queued, which is needed after changing the embedding model or the chunk size.
// Items that already have an active job are skipped. Returns how many items were queued.
export async function enqueueReindexJobs({ all = false, maxAttempts = 3 } = {}) {
  const { rowCount } = await pool.query(
    `INSERT INTO ingestion_jobs (item_id, max_attempts)
     SELECT i.id, $1
       FROM knowledge_items i
      WHERE i.status = 'completed'
        AND i.original_content IS NOT NULL
        AND ($2::boolean
             OR NOT EXISTS (SELECT 1 FROM knowledge_chunks c WHERE c.item_id = i.id)
             OR EXISTS (SELECT 1 FROM knowledge_chunks c WHERE c.item_id = i.id AND c.embedding IS NULL))
     ON CONFLICT DO NOTHING`,
    [maxAttempts, all]
  );
  return rowCount;
}
