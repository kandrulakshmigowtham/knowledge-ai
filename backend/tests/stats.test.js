import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

vi.mock('../src/repositories/stats.repository.js', async (importOriginal) => ({
  ...(await importOriginal()),
  getStats: vi.fn(),
}));

import * as stats from '../src/repositories/stats.repository.js';
import { createApp } from '../src/app.js';

const app = createApp();

describe('buildStats', () => {
  it('counts items by status and by type', () => {
    const result = stats.buildStats(
      [
        { status: 'completed', source_type: 'note', count: 3 },
        { status: 'completed', source_type: 'url', count: 2 },
        { status: 'failed', source_type: 'url', count: 1 },
        { status: 'pending', source_type: 'note', count: '4' },
      ],
      { total: 40, embedded: '38' }
    );

    expect(result).toEqual({
      items: {
        total: 10,
        byStatus: { pending: 4, processing: 0, completed: 5, failed: 1 },
        bySourceType: { note: 7, url: 3 },
      },
      chunks: { total: 40, embedded: 38 },
    });
  });

  it('returns zeros, with every key present, when there is nothing saved', () => {
    const result = stats.buildStats([], { total: 0, embedded: 0 });

    expect(result.items).toEqual({
      total: 0,
      byStatus: { pending: 0, processing: 0, completed: 0, failed: 0 },
      bySourceType: { note: 0, url: 0 },
    });
    expect(result.chunks).toEqual({ total: 0, embedded: 0 });
  });

  it('ignores a status it does not know instead of failing', () => {
    const result = stats.buildStats([{ status: 'archived', source_type: 'note', count: 2 }], {
      total: 0,
      embedded: 0,
    });

    expect(result.items.total).toBe(2);
    expect(result.items.byStatus).toEqual({ pending: 0, processing: 0, completed: 0, failed: 0 });
  });
});

describe('GET /stats', () => {
  beforeEach(() => vi.resetAllMocks());

  it('returns the statistics', async () => {
    const data = { items: { total: 1 }, chunks: { total: 2, embedded: 2 } };
    stats.getStats.mockResolvedValue(data);

    const res = await request(app).get('/stats');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data });
  });

  it('hides the details of database errors', async () => {
    stats.getStats.mockRejectedValue(new Error('relation "knowledge_items" does not exist'));

    const res = await request(app).get('/stats');

    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/knowledge_items|relation/);
  });
});
