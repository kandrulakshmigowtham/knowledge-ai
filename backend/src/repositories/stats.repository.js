import pool from '../database/pool.js';

const STATUSES = ['pending', 'processing', 'completed', 'failed'];
const SOURCE_TYPES = ['note', 'url'];

// Turns the grouped rows into the shape the API returns. Statuses and types that have no
// items are included with 0, so the interface never has to handle a missing key.
export function buildStats(itemRows, chunkRow) {
  const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  const bySourceType = Object.fromEntries(SOURCE_TYPES.map((t) => [t, 0]));
  let total = 0;

  for (const row of itemRows) {
    const count = Number(row.count);
    total += count;
    if (row.status in byStatus) byStatus[row.status] += count;
    if (row.source_type in bySourceType) bySourceType[row.source_type] += count;
  }

  return {
    items: { total, byStatus, bySourceType },
    chunks: { total: Number(chunkRow.total), embedded: Number(chunkRow.embedded) },
  };
}

export async function getStats() {
  const [items, chunks] = await Promise.all([
    pool.query(
      `SELECT status, source_type, count(*)::int AS count
         FROM knowledge_items
        GROUP BY status, source_type`
    ),
    pool.query(`SELECT count(*)::int AS total, count(embedding)::int AS embedded FROM knowledge_chunks`),
  ]);

  return buildStats(items.rows, chunks.rows[0]);
}
