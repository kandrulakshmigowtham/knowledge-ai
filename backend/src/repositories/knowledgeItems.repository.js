import pool from '../database/pool.js';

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

export async function createItem({ title, sourceType, originalContent, sourceUrl, metadata }) {
  const { rows } = await pool.query(
    `INSERT INTO knowledge_items (title, source_type, original_content, source_url, metadata)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING ${SUMMARY_COLUMNS}`,
    [title, sourceType, originalContent, sourceUrl, JSON.stringify(metadata ?? {})]
  );
  return mapSummary(rows[0]);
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
    `SELECT ${SUMMARY_COLUMNS}, original_content FROM knowledge_items WHERE id = $1`,
    [id]
  );
  if (rows.length === 0) return null;
  return { ...mapSummary(rows[0]), originalContent: rows[0].original_content };
}
