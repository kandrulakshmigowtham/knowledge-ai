// Tests the job queue against a real PostgreSQL database.
//
// Skipped unless TEST_DATABASE_URL is set. It creates its own temporary schema, applies the
// migrations there, and drops the schema afterwards, so your real data is not touched.
//
// Run:   $env:TEST_DATABASE_URL="postgresql://knowledge:knowledge_dev_password@localhost:5432/knowledge_ai"
//        npm test
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import pino from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// No Ollama needed here: embeddings are faked (every chunk gets the same vector).
vi.mock('../../src/services/embedding.service.js', async (importOriginal) => ({
  ...(await importOriginal()),
  embeddingService: {
    embedDocuments: async (texts) => texts.map(() => new Array(768).fill(0.01)),
  },
}));

const TEST_DB = process.env.TEST_DATABASE_URL;
const SCHEMA = `test_jobs_${process.pid}`;
const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir =
  process.env.TEST_MIGRATIONS_DIR ?? path.join(here, '../../src/database/migrations');

describe.skipIf(!TEST_DB)('ingestion job queue (real PostgreSQL)', () => {
  let admin;
  let pool;
  let items;
  let jobs;
  let createIngestionWorker;
  let processItem;

  const newItem = (overrides = {}) =>
    items.createItem({
      title: 'Test item',
      sourceType: 'note',
      originalContent: 'Some saved text to process.',
      sourceUrl: null,
      metadata: {},
      ...overrides,
    });

  const jobRow = async (itemId) =>
    (await pool.query('SELECT * FROM ingestion_jobs WHERE item_id = $1 ORDER BY created_at DESC', [itemId]))
      .rows[0];
  const itemRow = async (id) =>
    (await pool.query('SELECT status, error_message FROM knowledge_items WHERE id = $1', [id])).rows[0];

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: TEST_DB });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${SCHEMA}`);
    await admin.query(`SET search_path TO ${SCHEMA}, public`);

    const files = (await fs.readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      await admin.query(await fs.readFile(path.join(migrationsDir, file), 'utf8'));
    }

    // Everything the app code does now happens inside the temporary schema.
    process.env.DATABASE_URL = TEST_DB;
    process.env.PGOPTIONS = `-c search_path=${SCHEMA},public`;

    pool = (await import('../../src/database/pool.js')).default;
    items = await import('../../src/repositories/knowledgeItems.repository.js');
    jobs = await import('../../src/repositories/ingestionJobs.repository.js');
    ({ createIngestionWorker } = await import('../../src/worker/ingestionWorker.js'));
    ({ processItem } = await import('../../src/services/processing.service.js'));
  });

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin?.end();
  });

  beforeEach(async () => {
    await pool.query('TRUNCATE knowledge_items CASCADE');
  });

  it('queues a pending job together with every new item', async () => {
    const item = await newItem();

    const job = await jobRow(item.id);
    expect(job).toMatchObject({ status: 'pending', attempts: 0, max_attempts: 3 });
  });

  it('claims a job once and marks the item as processing', async () => {
    const item = await newItem();

    const claimed = await jobs.claimNextJob();

    expect(claimed).toMatchObject({ itemId: item.id, attempts: 1, maxAttempts: 3 });
    expect((await itemRow(item.id)).status).toBe('processing');
    expect(await jobs.claimNextJob()).toBeNull();
  });

  it('never hands the same job to two workers at the same time', async () => {
    for (let i = 0; i < 5; i += 1) await newItem({ title: `Item ${i}` });

    const results = await Promise.all(Array.from({ length: 10 }, () => jobs.claimNextJob()));

    const claimed = results.filter(Boolean);
    expect(claimed).toHaveLength(5);
    expect(new Set(claimed.map((j) => j.id)).size).toBe(5);
  });

  it('completes a job and its item', async () => {
    const item = await newItem();
    const claimed = await jobs.claimNextJob();

    await jobs.completeJob(claimed);

    expect((await jobRow(item.id)).status).toBe('completed');
    expect(await itemRow(item.id)).toEqual({ status: 'completed', error_message: null });
  });

  it('delays a rescheduled job until it is due, then runs it as attempt 2', async () => {
    const item = await newItem();
    const first = await jobs.claimNextJob();

    await jobs.rescheduleJob(first, {
      delaySeconds: 60,
      userMessage: 'Temporary problem',
      internalError: 'boom',
    });

    expect(await itemRow(item.id)).toEqual({ status: 'pending', error_message: 'Temporary problem' });
    expect(await jobs.claimNextJob()).toBeNull(); // not due for another minute

    await pool.query('UPDATE ingestion_jobs SET run_after = now() WHERE id = $1', [first.id]);
    const second = await jobs.claimNextJob();
    expect(second).toMatchObject({ id: first.id, attempts: 2 });
  });

  it('fails a job and its item, and lets the user retry', async () => {
    const item = await newItem();
    const claimed = await jobs.claimNextJob();
    await jobs.failJob(claimed, { userMessage: 'It broke', internalError: 'details' });

    expect(await itemRow(item.id)).toEqual({ status: 'failed', error_message: 'It broke' });

    expect(await items.retryItem(item.id)).toBe('queued');
    expect(await itemRow(item.id)).toEqual({ status: 'pending', error_message: null });
    expect(await jobRow(item.id)).toMatchObject({ status: 'pending', attempts: 0 });
  });

  it('only retries items that have failed', async () => {
    const item = await newItem();

    expect(await items.retryItem(item.id)).toBe('not_failed');
    expect(await items.retryItem('00000000-0000-4000-8000-000000000000')).toBe('not_found');
  });

  it('allows only one active job per item', async () => {
    const item = await newItem();

    await expect(
      pool.query('INSERT INTO ingestion_jobs (item_id) VALUES ($1)', [item.id])
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('recovers a job abandoned in processing by a stopped worker', async () => {
    const item = await newItem();
    const claimed = await jobs.claimNextJob();
    await pool.query("UPDATE ingestion_jobs SET locked_at = now() - interval '1 hour' WHERE id = $1", [
      claimed.id,
    ]);

    expect(await jobs.recoverStaleJobs({ olderThanSeconds: 600 })).toBe(1);

    expect((await jobRow(item.id)).status).toBe('pending');
    expect((await itemRow(item.id)).status).toBe('pending');
  });

  it('does not touch a job that is still within its time limit', async () => {
    await newItem();
    await jobs.claimNextJob();

    expect(await jobs.recoverStaleJobs({ olderThanSeconds: 600 })).toBe(0);
  });

  it('fails an abandoned job that has used all its attempts', async () => {
    const item = await newItem();
    const claimed = await jobs.claimNextJob();
    await pool.query(
      "UPDATE ingestion_jobs SET attempts = max_attempts, locked_at = now() - interval '1 hour' WHERE id = $1",
      [claimed.id]
    );

    await jobs.recoverStaleJobs({ olderThanSeconds: 600 });

    expect((await jobRow(item.id)).status).toBe('failed');
    expect((await itemRow(item.id)).status).toBe('failed');
  });

  it('deletes an item together with its jobs', async () => {
    const item = await newItem();

    expect(await items.deleteItem(item.id)).toBe(true);

    expect(await jobRow(item.id)).toBeUndefined();
    expect(await items.deleteItem(item.id)).toBe(false);
  });

  describe('worker with the real database', () => {
    const makeWorker = () =>
      createIngestionWorker({
        jobs,
        processItem,
        logger: pino({ level: 'silent' }),
        settings: { pollIntervalMs: 50, retryBaseSeconds: 5, lockTimeoutSeconds: 600 },
      });

    it('processes a saved note from pending to completed', async () => {
      const item = await newItem();

      expect(await makeWorker().runOnce()).toBe(1);

      expect(await itemRow(item.id)).toEqual({ status: 'completed', error_message: null });
      expect((await jobRow(item.id)).status).toBe('completed');

      const { rows } = await pool.query(
        'SELECT count(*)::int AS chunks, count(embedding)::int AS embedded FROM knowledge_chunks WHERE item_id = $1',
        [item.id]
      );
      expect(rows[0]).toEqual({ chunks: 1, embedded: 1 });
    });

    it('fails an item with no content immediately, without retrying', async () => {
      const item = await newItem();
      await pool.query('UPDATE knowledge_items SET original_content = NULL WHERE id = $1', [item.id]);

      await makeWorker().runOnce();

      expect(await itemRow(item.id)).toEqual({
        status: 'failed',
        error_message: 'The item has no content to process',
      });
      expect((await jobRow(item.id)).attempts).toBe(1);
    });
  });
});
