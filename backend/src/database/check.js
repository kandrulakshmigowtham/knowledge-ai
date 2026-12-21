import pool from './pool.js';

async function check() {
  const version = await pool.query('SHOW server_version');
  console.log(`PostgreSQL version: ${version.rows[0].server_version}`);

  const ext = await pool.query("SELECT extversion FROM pg_extension WHERE extname = 'vector'");
  if (ext.rowCount === 0) {
    throw new Error('pgvector extension is not installed. Run: npm run db:migrate');
  }
  console.log(`pgvector extension: ${ext.rows[0].extversion}`);

  const tables = await pool.query(`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' ORDER BY table_name
  `);
  console.log(`Tables: ${tables.rows.map((row) => row.table_name).join(', ')}`);

  // For the vector type, atttypmod stores the declared dimension.
  const dim = await pool.query(`
    SELECT atttypmod AS dimension FROM pg_attribute
    WHERE attrelid = 'knowledge_chunks'::regclass AND attname = 'embedding'
  `);
  console.log(`knowledge_chunks.embedding dimension: ${dim.rows[0].dimension}`);

  const sim = await pool.query(
    "SELECT '[1,0,0]'::vector <=> '[0,1,0]'::vector AS cosine_distance"
  );
  console.log(`Cosine distance sanity check ([1,0,0] vs [0,1,0]): ${sim.rows[0].cosine_distance}`);
}

check()
  .then(() => pool.end())
  .catch(async (err) => {
    console.error(`Database check failed: ${err.message}`);
    await pool.end();
    process.exit(1);
  });
