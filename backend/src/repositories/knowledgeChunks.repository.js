import pool from '../database/pool.js';
import { toVectorLiteral } from '../utils/vector.js';

// Replaces all chunks of an item with the given ones, in one transaction, so a search never
// sees half of an old set and half of a new one. If anything fails, the old chunks stay.
//
// chunks: [{ index, text, embedding? }]. `embedding` is an array of numbers; a chunk without
// one is stored without a vector and is not found by searches.
// Returns the number of chunks stored.
export async function replaceChunks(itemId, chunks) {
  const vectors = chunks.map((c) => (c.embedding ? toVectorLiteral(c.embedding) : null));

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM knowledge_chunks WHERE item_id = $1', [itemId]);

    if (chunks.length > 0) {
      await client.query(
        `INSERT INTO knowledge_chunks (item_id, chunk_index, chunk_text, embedding)
         SELECT $1, t.chunk_index, t.chunk_text, t.embedding::vector
         FROM unnest($2::int[], $3::text[], $4::text[]) AS t(chunk_index, chunk_text, embedding)`,
        [itemId, chunks.map((c) => c.index), chunks.map((c) => c.text), vectors]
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

// How many chunks exist in total and how many of them can be searched (have a vector).
export async function getChunkStats() {
  const { rows } = await pool.query(
    `SELECT count(*)::int AS total, count(embedding)::int AS embedded FROM knowledge_chunks`
  );
  return rows[0];
}

// The chunks closest in meaning to a question vector, best first, with the item each one
// belongs to. Only chunks that have a vector can be found.
//
// score = cosine similarity = 1 - cosine distance: 1 means the same direction (same meaning),
// 0 means unrelated. The ORDER BY uses the HNSW index on the embedding column.
export async function searchSimilar(queryVector, limit) {
  const { rows } = await pool.query(
    `SELECT c.id AS chunk_id, c.item_id, c.chunk_index, c.chunk_text,
            i.title, i.source_type, i.source_url,
            1 - (c.embedding <=> $1::vector) AS score
       FROM knowledge_chunks c
       JOIN knowledge_items i ON i.id = c.item_id
      WHERE c.embedding IS NOT NULL
      ORDER BY c.embedding <=> $1::vector
      LIMIT $2`,
    [toVectorLiteral(queryVector), limit]
  );
  return rows;
}

