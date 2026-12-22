import pool from '../database/pool.js';

// Confirms the database accepts connections and queries.
export async function ping() {
  await pool.query('SELECT 1');
  return true;
}
