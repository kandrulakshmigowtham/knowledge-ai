import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

vi.mock('../src/services/search.service.js', () => ({ searchKnowledge: vi.fn() }));

import { searchKnowledge } from '../src/services/search.service.js';
import { OllamaError } from '../src/clients/ollama.client.js';
import { createApp } from '../src/app.js';
import { limits } from '../src/config/limits.js';

const app = createApp();
const post = (body) => request(app).post('/search').send(body);

describe('POST /search', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    searchKnowledge.mockResolvedValue([]);
  });

  it('returns the matches with metadata', async () => {
    searchKnowledge.mockResolvedValue([{ chunkId: 'c1', title: 'A', score: 0.8, text: 'hello' }]);

    const res = await post({ query: 'what is this?', limit: 3 });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([{ chunkId: 'c1', title: 'A', score: 0.8, text: 'hello' }]);
    expect(res.body.meta).toMatchObject({ query: 'what is this?', limit: 3, count: 1 });
    expect(typeof res.body.meta.minScore).toBe('number');
    expect(searchKnowledge).toHaveBeenCalledWith('what is this?', { limit: 3 });
  });

  it('uses the default limit and trims the question', async () => {
    await post({ query: '   spaced out   ' });

    expect(searchKnowledge).toHaveBeenCalledWith('spaced out', { limit: limits.searchDefaultLimit });
  });

  it('returns an empty list, not an error, when nothing is relevant', async () => {
    const res = await post({ query: 'unrelated' });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
    expect(res.body.meta.count).toBe(0);
  });

  it.each([
    ['a missing query', {}],
    ['an empty query', { query: '' }],
    ['a whitespace-only query', { query: '   \n ' }],
    ['a query that is not text', { query: 42 }],
    ['a query that is too long', { query: 'x'.repeat(limits.searchQueryMaxChars + 1) }],
    ['a limit of 0', { query: 'q', limit: 0 }],
    ['a limit above the maximum', { query: 'q', limit: limits.searchMaxLimit + 1 }],
    ['a fractional limit', { query: 'q', limit: 2.5 }],
    ['a limit that is text', { query: 'q', limit: '5' }],
  ])('rejects %s with 400 and does not search', async (_name, body) => {
    const res = await post(body);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(searchKnowledge).not.toHaveBeenCalled();
  });

  it('accepts a question of exactly the maximum length', async () => {
    const res = await post({ query: 'x'.repeat(limits.searchQueryMaxChars) });

    expect(res.status).toBe(200);
  });

  it('rejects malformed JSON with 400', async () => {
    const res = await request(app).post('/search').set('Content-Type', 'application/json').send('{"query": ');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('reports 503 with a helpful message when Ollama is down', async () => {
    searchKnowledge.mockRejectedValue(new OllamaError('OLLAMA_UNAVAILABLE', 'Make sure Ollama is running.'));

    const res = await post({ query: 'q' });

    expect(res.status).toBe(503);
    expect(res.body.error).toEqual({ code: 'OLLAMA_UNAVAILABLE', message: 'Make sure Ollama is running.' });
  });

  it('hides the details of unexpected errors', async () => {
    searchKnowledge.mockRejectedValue(new Error('relation "knowledge_chunks" does not exist'));

    const res = await post({ query: 'q' });

    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/knowledge_chunks|stack/);
  });

  it('only accepts POST', async () => {
    const res = await request(app).get('/search?query=hello');

    expect(res.status).toBe(404);
  });
});
