import pool from '../database/pool.js';

// Replaces all chunks of an item with the given ones, in one transaction, so a search never
// sees half of an old set and half of a new one. Embeddings are added in a later step, so
// the new chunks start without one.
//
// chunks: [{ index, text }]. Returns the number of chunks stored.
export async function replaceChunks(itemId, chunks) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM knowledge_chunks WHERE item_id = $1', [itemId]);

    if (chunks.length > 0) {
      await client.query(
        `INSERT INTO knowledge_chunks (item_id, chunk_index, chunk_text)
         SELECT $1, t.chunk_index, t.chunk_text
         FROM unnest($2::int[], $3::text[]) AS t(chunk_index, chunk_text)`,
        [itemId, chunks.map((c) => c.index), chunks.map((c) => c.text)]
      );
    }

    await client.query('COMMIT');
    return chunks.length;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function countChunks(itemId) {
  const { rows } = await pool.query(
    'SELECT count(*)::int AS count FROM knowledge_chunks WHERE item_id = $1',
    [itemId]
  );
  return rows[0].count;
}
