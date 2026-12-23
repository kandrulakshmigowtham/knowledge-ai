import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

vi.mock('../src/repositories/knowledgeItems.repository.js', () => ({
  createItem: vi.fn(),
  findItemBySourceUrl: vi.fn(),
  listItems: vi.fn(),
  getItemById: vi.fn(),
  deleteItem: vi.fn(),
  retryItem: vi.fn(),
}));

import * as repo from '../src/repositories/knowledgeItems.repository.js';
import { createApp } from '../src/app.js';

const app = createApp();
const ID = '11111111-1111-4111-8111-111111111111';

describe('GET /items', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('returns items with pagination metadata and default paging', async () => {
    repo.listItems.mockResolvedValue({ items: [{ id: ID, title: 'A' }], total: 1 });

    const res = await request(app).get('/items');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.meta).toEqual({ total: 1, limit: 20, offset: 0 });
    expect(repo.listItems).toHaveBeenCalledWith({ limit: 20, offset: 0 });
  });

  it('passes validated filters to the repository', async () => {
    repo.listItems.mockResolvedValue({ items: [], total: 0 });

    const res = await request(app).get(
      '/items?status=completed&sourceType=note&q=%20idea%20&limit=5&offset=10'
    );

    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({ total: 0, limit: 5, offset: 10 });
    expect(repo.listItems).toHaveBeenCalledWith({
      limit: 5,
      offset: 10,
      status: 'completed',
      sourceType: 'note',
      q: 'idea',
    });
  });

  it.each([
    ['limit of zero', '?limit=0'],
    ['limit above the maximum', '?limit=500'],
    ['non-numeric limit', '?limit=abc'],
    ['negative offset', '?offset=-1'],
    ['unknown status', '?status=bogus'],
    ['unknown source type', '?sourceType=pdf'],
  ])('rejects %s with 400', async (_name, query) => {
    const res = await request(app).get(`/items${query}`);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(repo.listItems).not.toHaveBeenCalled();
  });
});

describe('GET /items/:id', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('returns the item including its original content', async () => {
    repo.getItemById.mockResolvedValue({ id: ID, title: 'A', originalContent: 'full text' });

    const res = await request(app).get(`/items/${ID}`);

    expect(res.status).toBe(200);
    expect(res.body.data.originalContent).toBe('full text');
    expect(repo.getItemById).toHaveBeenCalledWith(ID);
  });

  it('returns 404 when the item does not exist', async () => {
    repo.getItemById.mockResolvedValue(null);

    const res = await request(app).get(`/items/${ID}`);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('returns 400 for an id that is not a UUID', async () => {
    const res = await request(app).get('/items/not-a-uuid');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(repo.getItemById).not.toHaveBeenCalled();
  });
});

describe('DELETE /items/:id', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('deletes an item and returns 204 with no body', async () => {
    repo.deleteItem.mockResolvedValue(true);

    const res = await request(app).delete(`/items/${ID}`);

    expect(res.status).toBe(204);
    expect(res.text).toBe('');
    expect(repo.deleteItem).toHaveBeenCalledWith(ID);
  });

  it('returns 404 when the item does not exist', async () => {
    repo.deleteItem.mockResolvedValue(false);

    const res = await request(app).delete(`/items/${ID}`);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('returns 400 for an id that is not a UUID', async () => {
    const res = await request(app).delete('/items/123');

    expect(res.status).toBe(400);
    expect(repo.deleteItem).not.toHaveBeenCalled();
  });
});

describe('POST /items/:id/retry', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('queues a failed item again and returns 202', async () => {
    repo.retryItem.mockResolvedValue('queued');

    const res = await request(app).post(`/items/${ID}/retry`);

    expect(res.status).toBe(202);
    expect(res.body.data).toEqual({ id: ID, status: 'pending' });
  });

  it('returns 409 when the item has not failed', async () => {
    repo.retryItem.mockResolvedValue('not_failed');

    const res = await request(app).post(`/items/${ID}/retry`);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NOT_FAILED');
  });

  it('returns 404 when the item does not exist', async () => {
    repo.retryItem.mockResolvedValue('not_found');

    const res = await request(app).post(`/items/${ID}/retry`);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('returns 400 for an id that is not a UUID', async () => {
    const res = await request(app).post('/items/nope/retry');

    expect(res.status).toBe(400);
    expect(repo.retryItem).not.toHaveBeenCalled();
  });
});
