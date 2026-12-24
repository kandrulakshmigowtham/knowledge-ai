import pool from '../database/pool.js';
import { env } from '../config/env.js';
import { enqueueJob } from './ingestionJobs.repository.js';

// Columns returned for list views and create responses (no large original_content).
const SUMMARY_COLUMNS = `id, title, source_type, source_url, status, error_message,
  metadata, created_at, updated_at`;

function mapSummary(row) {
  return {
    id: row.id,
    title: row.title,
    sourceType: row.source_type,
    sourceUrl: row.source_url,
    status: row.status,
    errorMessage: row.error_message,
    metadata: row.metadata,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// Escapes LIKE wildcards so user input is matched literally.
function escapeLike(value) {
  return value.replace(/[\\%_]/g, '\\$&');
}

// Saves an item and queues its background processing job in one transaction,
// so an item can never be saved without a job.
export async function createItem({ title, sourceType, originalContent, sourceUrl, metadata }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `INSERT INTO knowledge_items (title, source_type, original_content, source_url, metadata)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING ${SUMMARY_COLUMNS}`,
      [title, sourceType, originalContent, sourceUrl, JSON.stringify(metadata ?? {})]
    );
    await enqueueJob(client, rows[0].id, env.JOB_MAX_ATTEMPTS);
    await client.query('COMMIT');
    return mapSummary(rows[0]);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function findItemBySourceUrl(sourceUrl) {
  const { rows } = await pool.query(
    'SELECT id FROM knowledge_items WHERE source_url = $1 LIMIT 1',
    [sourceUrl]
  );
  return rows[0] ?? null;
}

export async function listItems({ limit, offset, status, sourceType, q }) {
  const conditions = [];
  const params = [];

  if (status) {
    params.push(status);
    conditions.push(`status = $${params.length}`);
  }
  if (sourceType) {
    params.push(sourceType);
    conditions.push(`source_type = $${params.length}`);
  }
  if (q) {
    params.push(`%${escapeLike(q)}%`);
    conditions.push(`title ILIKE $${params.length}`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const countResult = await pool.query(
    `SELECT count(*)::int AS total FROM knowledge_items ${where}`,
    params
  );

  const listParams = [...params, limit, offset];
  const { rows } = await pool.query(
    `SELECT ${SUMMARY_COLUMNS} FROM knowledge_items
     ${where}
     ORDER BY created_at DESC, id
     LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );

  return { items: rows.map(mapSummary), total: countResult.rows[0].total };
}

export async function getItemById(id) {
  const { rows } = await pool.query(
    `SELECT ${SUMMARY_COLUMNS}, original_content,
            (SELECT count(*)::int FROM knowledge_chunks WHERE item_id = knowledge_items.id) AS chunk_count
       FROM knowledge_items WHERE id = $1`,
    [id]
  );
  if (rows.length === 0) return null;
  return {
    ...mapSummary(rows[0]),
    originalContent: rows[0].original_content,
    chunkCount: rows[0].chunk_count,
  };
}

// Deletes an item. Its chunks and jobs are removed by ON DELETE CASCADE.
export async function deleteItem(id) {
  const { rowCount } = await pool.query('DELETE FROM knowledge_items WHERE id = $1', [id]);
  return rowCount > 0;
}

// Queues a failed item for another round of processing.
// Returns 'queued', 'not_found' or 'not_failed'.
export async function retryItem(id) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query(
      'SELECT status FROM knowledge_items WHERE id = $1 FOR UPDATE',
      [id]
    );
    if (rows.length === 0) {
      await client.query('ROLLBACK');
      return 'not_found';
    }
    if (rows[0].status !== 'failed') {
      await client.query('ROLLBACK');
      return 'not_failed';
    }

    await client.query(
      "UPDATE knowledge_items SET status = 'pending', error_message = NULL WHERE id = $1",
      [id]
    );
    await enqueueJob(client, id, env.JOB_MAX_ATTEMPTS);
    await client.query('COMMIT');
    return 'queued';
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
