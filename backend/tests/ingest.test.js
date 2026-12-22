import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

vi.mock('../src/repositories/knowledgeItems.repository.js', () => ({
  createItem: vi.fn(),
  listItems: vi.fn(),
  getItemById: vi.fn(),
}));

import * as repo from '../src/repositories/knowledgeItems.repository.js';
import { createApp } from '../src/app.js';

const app = createApp();
const ID = '11111111-1111-4111-8111-111111111111';

describe('POST /ingest (note)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('stores a normalized note and returns its id and status', async () => {
    repo.createItem.mockResolvedValue({
      id: ID,
      title: 'My idea',
      sourceType: 'note',
      status: 'pending',
    });

    const res = await request(app)
      .post('/ingest')
      .send({ type: 'note', title: '  My   idea ', content: 'Line one\r\n\r\n\r\n\r\nLine two  ' });

    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({
      id: ID,
      title: 'My idea',
      sourceType: 'note',
      status: 'pending',
    });
    expect(repo.createItem).toHaveBeenCalledWith({
      title: 'My idea',
      sourceType: 'note',
      originalContent: 'Line one\n\nLine two',
      sourceUrl: null,
      metadata: { charCount: 18, wordCount: 4 },
    });
  });

  it('derives a title from the content when none is given', async () => {
    repo.createItem.mockResolvedValue({ id: ID, title: 'x', sourceType: 'note', status: 'pending' });

    await request(app)
      .post('/ingest')
      .send({ type: 'note', content: 'First line is the title\nsecond line' });

    expect(repo.createItem).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'First line is the title' })
    );
  });

  it.each([
    ['missing content', { type: 'note' }],
    ['whitespace-only content', { type: 'note', content: '  \n \t ' }],
    ['non-string content', { type: 'note', content: 123 }],
    ['content over the limit', { type: 'note', content: 'a'.repeat(50001) }],
    ['title over the limit', { type: 'note', content: 'ok', title: 't'.repeat(201) }],
    ['unknown type', { type: 'wat', content: 'ok' }],
    ['empty body', {}],
  ])('rejects %s with 400 and stores nothing', async (_name, body) => {
    const res = await request(app).post('/ingest').send(body);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(repo.createItem).not.toHaveBeenCalled();
  });

  it('returns 501 for URL ingestion until it is implemented', async () => {
    const res = await request(app)
      .post('/ingest')
      .send({ type: 'url', url: 'https://example.com' });

    expect(res.status).toBe(501);
    expect(res.body.error.code).toBe('NOT_IMPLEMENTED');
    expect(repo.createItem).not.toHaveBeenCalled();
  });

  it('returns a generic 500 when the database fails', async () => {
    repo.createItem.mockRejectedValue(new Error('db exploded at 10.0.0.9'));

    const res = await request(app).post('/ingest').send({ type: 'note', content: 'hello' });

    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(res.body)).not.toContain('10.0.0.9');
  });
});
