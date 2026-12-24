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
  let jobs;
  let statsRepo;
  let hasPgvector = false;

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

    hasPgvector =
      (await admin.query("SELECT 1 FROM pg_extension WHERE extname = 'vector'")).rowCount > 0;

    process.env.DATABASE_URL = TEST_DB;
    process.env.PGOPTIONS = `-c search_path=${SCHEMA},public`;

    pool = (await import('../../src/database/pool.js')).default;
    items = await import('../../src/repositories/knowledgeItems.repository.js');
    chunksRepo = await import('../../src/repositories/knowledgeChunks.repository.js');
    jobs = await import('../../src/repositories/ingestionJobs.repository.js');
    statsRepo = await import('../../src/repositories/stats.repository.js');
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

  // The tests below use real vectors, so they need the pgvector extension (the Docker
  // image has it).
  describe('embeddings', () => {
    const DIMS = 768;
    // A vector that points mostly along one axis, so similarity is easy to predict.
    const axis = (i, strength = 1) => {
      const v = new Array(DIMS).fill(0.001);
      v[i] = strength;
      return v;
    };

    it('stores a vector for each chunk', async (ctx) => {
      if (!hasPgvector) return ctx.skip();
      const item = await newItem('placeholder');

      await chunksRepo.replaceChunks(item.id, [
        { index: 0, text: 'about cats', embedding: axis(0) },
        { index: 1, text: 'about taxes', embedding: axis(1) },
      ]);

      const { rows } = await pool.query(
        'SELECT chunk_index, vector_dims(embedding) AS dims FROM knowledge_chunks WHERE item_id = $1 ORDER BY chunk_index',
        [item.id]
      );
      expect(rows).toEqual([
        { chunk_index: 0, dims: DIMS },
        { chunk_index: 1, dims: DIMS },
      ]);
    });

    it('finds the closest chunk by cosine distance', async (ctx) => {
      if (!hasPgvector) return ctx.skip();
      const item = await newItem('placeholder');
      await chunksRepo.replaceChunks(item.id, [
        { index: 0, text: 'about cats', embedding: axis(0) },
        { index: 1, text: 'about taxes', embedding: axis(1) },
        { index: 2, text: 'about boats', embedding: axis(2) },
      ]);

      const question = `[${axis(1, 0.9).join(',')}]`;
      const { rows } = await pool.query(
        `SELECT chunk_text FROM knowledge_chunks
          WHERE item_id = $1 AND embedding IS NOT NULL
          ORDER BY embedding <=> $2::vector LIMIT 1`,
        [item.id, question]
      );

      expect(rows[0].chunk_text).toBe('about taxes');
    });

    it('rejects a vector of the wrong size and keeps the old chunks', async (ctx) => {
      if (!hasPgvector) return ctx.skip();
      const item = await newItem('placeholder');
      await chunksRepo.replaceChunks(item.id, [{ index: 0, text: 'keep me', embedding: axis(0) }]);

      await expect(
        chunksRepo.replaceChunks(item.id, [{ index: 0, text: 'bad', embedding: [0.1, 0.2, 0.3] }])
      ).rejects.toThrow();

      const rows = await storedChunks(item.id);
      expect(rows.map((r) => r.chunk_text)).toEqual(['keep me']);
    });

    it('counts embedded and unembedded chunks', async (ctx) => {
      if (!hasPgvector) return ctx.skip();
      const before = await chunksRepo.getChunkStats();
      const item = await newItem('placeholder');
      await chunksRepo.replaceChunks(item.id, [
        { index: 0, text: 'with vector', embedding: axis(0) },
        { index: 1, text: 'without vector' },
      ]);

      const after = await chunksRepo.getChunkStats();

      expect(after.total - before.total).toBe(2);
      expect(after.embedded - before.embedded).toBe(1);
    });
  });

  describe('similarity search', () => {
    const DIMS = 768;
    const axis = (i, strength = 1) => {
      const v = new Array(DIMS).fill(0.001);
      v[i] = strength;
      return v;
    };

    async function itemWithChunks(title, chunkList) {
      const item = await items.createItem({
        title,
        sourceType: 'note',
        originalContent: 'placeholder',
        sourceUrl: null,
        metadata: {},
      });
      await chunksRepo.replaceChunks(item.id, chunkList);
      return item;
    }

    it('returns the closest chunks first, with their item and a similarity score', async (ctx) => {
      if (!hasPgvector) return ctx.skip();
      const cats = await itemWithChunks('Cats', [
        { index: 0, text: 'cats purr', embedding: axis(10) },
        { index: 1, text: 'cats sleep', embedding: axis(11) },
      ]);
      await itemWithChunks('Taxes', [{ index: 0, text: 'taxes are due', embedding: axis(12) }]);

      const rows = await chunksRepo.searchSimilar(axis(10, 0.9), 3);

      expect(rows[0]).toMatchObject({
        item_id: cats.id,
        title: 'Cats',
        source_type: 'note',
        source_url: null,
        chunk_index: 0,
        chunk_text: 'cats purr',
      });
      expect(Number(rows[0].score)).toBeGreaterThan(0.99); // same direction
      expect(Number(rows[1].score)).toBeLessThan(0.1); // different direction
      const scores = rows.map((r) => Number(r.score));
      expect(scores).toEqual([...scores].sort((a, b) => b - a));
    });

    it('respects the limit', async (ctx) => {
      if (!hasPgvector) return ctx.skip();
      await itemWithChunks('Many', [
        { index: 0, text: 'a', embedding: axis(20) },
        { index: 1, text: 'b', embedding: axis(21) },
        { index: 2, text: 'c', embedding: axis(22) },
      ]);

      expect(await chunksRepo.searchSimilar(axis(20), 2)).toHaveLength(2);
    });

    it('never returns chunks that have no vector yet', async (ctx) => {
      if (!hasPgvector) return ctx.skip();
      await itemWithChunks('Half ready', [
        { index: 0, text: 'has a vector', embedding: axis(30) },
        { index: 1, text: 'no vector yet' },
      ]);

      const texts = (await chunksRepo.searchSimilar(axis(30), 50)).map((r) => r.chunk_text);

      expect(texts).toContain('has a vector');
      expect(texts).not.toContain('no vector yet');
    });

    it('rejects a question vector of the wrong size', async (ctx) => {
      if (!hasPgvector) return ctx.skip();

      await expect(chunksRepo.searchSimilar([0.1, 0.2, 0.3], 5)).rejects.toThrow();
    });
  });

  describe('statistics and item details', () => {
    it('counts items by status and type, and chunks', async () => {
      const before = await statsRepo.getStats();
      const item = await newItem('a note');
      await chunksRepo.replaceChunks(item.id, [
        { index: 0, text: 'a' },
        { index: 1, text: 'b' },
      ]);

      const after = await statsRepo.getStats();

      expect(after.items.total - before.items.total).toBe(1);
      expect(after.items.byStatus.pending - before.items.byStatus.pending).toBe(1);
      expect(after.items.bySourceType.note - before.items.bySourceType.note).toBe(1);
      expect(after.chunks.total - before.chunks.total).toBe(2);
      expect(after.chunks.embedded).toBe(before.chunks.embedded);
    });

    it('includes the number of chunks in the item details', async () => {
      const item = await newItem('some text');
      expect((await items.getItemById(item.id)).chunkCount).toBe(0);

      await chunksRepo.replaceChunks(item.id, [
        { index: 0, text: 'a' },
        { index: 1, text: 'b' },
        { index: 2, text: 'c' },
      ]);

      const details = await items.getItemById(item.id);
      expect(details.chunkCount).toBe(3);
      expect(details.originalContent).toBe('some text');
    });
  });

  describe('reindex queue', () => {
    const activeJobs = async (itemId) =>
      (
        await pool.query(
          "SELECT count(*)::int AS n FROM ingestion_jobs WHERE item_id = $1 AND status IN ('pending','processing')",
          [itemId]
        )
      ).rows[0].n;

    const completedItem = async (text = 'Some completed text') => {
      const item = await newItem(text);
      await pool.query("UPDATE knowledge_items SET status = 'completed' WHERE id = $1", [item.id]);
      await pool.query("UPDATE ingestion_jobs SET status = 'completed' WHERE item_id = $1", [item.id]);
      return item;
    };

    it('queues a completed item that has no chunks', async () => {
      const item = await completedItem();

      await jobs.enqueueReindexJobs();

      expect(await activeJobs(item.id)).toBe(1);
    });

    it('queues a completed item that has a chunk without a vector', async () => {
      const item = await completedItem();
      await chunksRepo.replaceChunks(item.id, [{ index: 0, text: 'no vector yet' }]);

      await jobs.enqueueReindexJobs();

      expect(await activeJobs(item.id)).toBe(1);
    });

    it('leaves alone an item whose chunks all have vectors, unless all is set', async (ctx) => {
      if (!hasPgvector) return ctx.skip();
      const item = await completedItem();
      await chunksRepo.replaceChunks(item.id, [
        { index: 0, text: 'ready', embedding: new Array(768).fill(0.01) },
      ]);

      await jobs.enqueueReindexJobs();
      expect(await activeJobs(item.id)).toBe(0);

      await jobs.enqueueReindexJobs({ all: true });
      expect(await activeJobs(item.id)).toBe(1);
    });

    it('does not queue an item twice, or items that are not completed', async () => {
      const done = await completedItem();
      const failed = await newItem('failed one');
      await pool.query("UPDATE knowledge_items SET status = 'failed' WHERE id = $1", [failed.id]);
      await pool.query("UPDATE ingestion_jobs SET status = 'failed' WHERE item_id = $1", [failed.id]);

      await jobs.enqueueReindexJobs();
      await jobs.enqueueReindexJobs();

      expect(await activeJobs(done.id)).toBe(1);
      expect(await activeJobs(failed.id)).toBe(0);
    });

    it('returns how many items were queued', async () => {
      await pool.query("UPDATE ingestion_jobs SET status = 'completed' WHERE status = 'pending'");
      await completedItem('one');
      await completedItem('two');

      expect(await jobs.enqueueReindexJobs({ all: true })).toBeGreaterThanOrEqual(2);
    });
  });
});
