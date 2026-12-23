// Tests storing chunks against a real PostgreSQL database.
//
// Skipped unless TEST_DATABASE_URL is set. Like the job queue test, it works in its own
// temporary schema and drops it afterwards.
//
// Run:   $env:TEST_DATABASE_URL="postgresql://knowledge:knowledge_dev_password@localhost:5432/knowledge_ai"
//        npm test
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const TEST_DB = process.env.TEST_DATABASE_URL;
const SCHEMA = `test_chunks_${process.pid}`;
const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir =
  process.env.TEST_MIGRATIONS_DIR ?? path.join(here, '../../src/database/migrations');

describe.skipIf(!TEST_DB)('chunk storage and processing (real PostgreSQL)', () => {
  let admin;
  let pool;
  let items;
  let chunksRepo;
  let processItem;

  const newItem = (originalContent) =>
    items.createItem({
      title: 'Chunk test',
      sourceType: 'note',
      originalContent,
      sourceUrl: null,
      metadata: {},
    });

  const storedChunks = async (itemId) =>
    (
      await pool.query(
        'SELECT chunk_index, chunk_text, embedding FROM knowledge_chunks WHERE item_id = $1 ORDER BY chunk_index',
        [itemId]
      )
    ).rows;

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: TEST_DB });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${SCHEMA}`);
    await admin.query(`SET search_path TO ${SCHEMA}, public`);

    const files = (await fs.readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      await admin.query(await fs.readFile(path.join(migrationsDir, file), 'utf8'));
    }

    process.env.DATABASE_URL = TEST_DB;
    process.env.PGOPTIONS = `-c search_path=${SCHEMA},public`;

    pool = (await import('../../src/database/pool.js')).default;
    items = await import('../../src/repositories/knowledgeItems.repository.js');
    chunksRepo = await import('../../src/repositories/knowledgeChunks.repository.js');
    ({ processItem } = await import('../../src/services/processing.service.js'));
  });

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin?.end();
  });

  it('stores chunks in order, without embeddings yet', async () => {
    const item = await newItem('placeholder');
    await chunksRepo.replaceChunks(item.id, [
      { index: 0, text: 'first' },
      { index: 1, text: 'second' },
      { index: 2, text: 'third' },
    ]);

    const rows = await storedChunks(item.id);
    expect(rows.map((r) => r.chunk_text)).toEqual(['first', 'second', 'third']);
    expect(rows.map((r) => r.chunk_index)).toEqual([0, 1, 2]);
    expect(rows.every((r) => r.embedding === null)).toBe(true);
  });

  it('replaces the old chunks instead of adding to them', async () => {
    const item = await newItem('placeholder');
    await chunksRepo.replaceChunks(item.id, [
      { index: 0, text: 'old a' },
      { index: 1, text: 'old b' },
      { index: 2, text: 'old c' },
    ]);
    await chunksRepo.replaceChunks(item.id, [{ index: 0, text: 'new only' }]);

    const rows = await storedChunks(item.id);
    expect(rows.map((r) => r.chunk_text)).toEqual(['new only']);
  });

  it('keeps the old chunks if the new set cannot be stored', async () => {
    const item = await newItem('placeholder');
    await chunksRepo.replaceChunks(item.id, [{ index: 0, text: 'keep me' }]);

    // Two chunks with the same index violate UNIQUE (item_id, chunk_index).
    await expect(
      chunksRepo.replaceChunks(item.id, [
        { index: 0, text: 'x' },
        { index: 0, text: 'y' },
      ])
    ).rejects.toThrow();

    const rows = await storedChunks(item.id);
    expect(rows.map((r) => r.chunk_text)).toEqual(['keep me']);
  });

  it('stores text with quotes, backslashes, newlines and unicode unchanged', async () => {
    const item = await newItem('placeholder');
    const tricky = `It's "quoted"; back\\slash\nnew line\t tab ${'😀'} नमस्ते $1 $$ ; DROP TABLE x;--`;
    await chunksRepo.replaceChunks(item.id, [{ index: 0, text: tricky }]);

    const [row] = await storedChunks(item.id);
    expect(row.chunk_text).toBe(tricky);
  });

  it('removes an item\'s chunks when the item is deleted', async () => {
    const item = await newItem('placeholder');
    await chunksRepo.replaceChunks(item.id, [{ index: 0, text: 'a' }]);

    await items.deleteItem(item.id);

    expect(await chunksRepo.countChunks(item.id)).toBe(0);
  });

  it('processItem chunks a long item and can safely run twice', async () => {
    const content = Array.from(
      { length: 300 },
      (_, i) => `Sentence ${i} explains point ${i} of the topic.`
    ).join(' ');
    const item = await newItem(content);

    const first = await processItem(item.id);
    const countAfterFirst = await chunksRepo.countChunks(item.id);
    const second = await processItem(item.id);
    const rows = await storedChunks(item.id);

    expect(first.chunkCount).toBeGreaterThan(5);
    expect(second.chunkCount).toBe(first.chunkCount);
    expect(rows.length).toBe(countAfterFirst);
    expect(rows.map((r) => r.chunk_index)).toEqual(rows.map((_, i) => i));
    for (const row of rows) expect(row.chunk_text.length).toBeLessThanOrEqual(1000);
    expect(rows[0].chunk_text.startsWith('Sentence 0 ')).toBe(true);
    expect(rows.at(-1).chunk_text.endsWith('point 299 of the topic.')).toBe(true);
  });
});
