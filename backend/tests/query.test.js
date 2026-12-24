import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

vi.mock('../src/services/query.service.js', () => ({
  answerQuestion: vi.fn(),
  queryModel: () => 'test-model',
  queryMinScore: () => 0.6,
}));

import { answerQuestion } from '../src/services/query.service.js';
import { OllamaError } from '../src/clients/ollama.client.js';
import { createApp } from '../src/app.js';
import { limits } from '../src/config/limits.js';

const app = createApp();
const post = (body) => request(app).post('/query').send(body);

const answered = { answer: 'It works [1].', answered: true, sources: [{ number: 1, cited: true }] };

describe('POST /query', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    answerQuestion.mockResolvedValue(answered);
  });

  it('returns the answer, its sources and metadata', async () => {
    const res = await post({ question: 'How does it work?' });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(answered);
    expect(res.body.meta).toEqual({ question: 'How does it work?', model: 'test-model', minScore: 0.6 });
  });

  it('trims the question and uses the default number of sources', async () => {
    await post({ question: '  spaced out  ' });

    expect(answerQuestion).toHaveBeenCalledWith('spaced out', { limit: limits.queryContextChunks });
  });

  it('passes a custom number of sources', async () => {
    await post({ question: 'q', limit: 3 });

    expect(answerQuestion).toHaveBeenCalledWith('q', { limit: 3 });
  });

  it('returns 200 with answered: false when nothing relevant was found', async () => {
    answerQuestion.mockResolvedValue({ answer: 'No info.', answered: false, sources: [] });

    const res = await post({ question: 'unrelated' });

    expect(res.status).toBe(200);
    expect(res.body.data.answered).toBe(false);
    expect(res.body.data.sources).toEqual([]);
  });

  it.each([
    ['a missing question', {}],
    ['an empty question', { question: '' }],
    ['a whitespace-only question', { question: ' \n ' }],
    ['a question that is not text', { question: ['a'] }],
    ['a question that is too long', { question: 'x'.repeat(limits.searchQueryMaxChars + 1) }],
    ['a limit of 0', { question: 'q', limit: 0 }],
    ['a limit above the maximum', { question: 'q', limit: limits.queryMaxContextChunks + 1 }],
    ['a limit that is text', { question: 'q', limit: '3' }],
  ])('rejects %s with 400 and does not call the model', async (_name, body) => {
    const res = await post(body);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(answerQuestion).not.toHaveBeenCalled();
  });

  it('rejects malformed JSON with 400', async () => {
    const res = await request(app).post('/query').set('Content-Type', 'application/json').send('{"question": ');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it.each([
    ['OLLAMA_UNAVAILABLE', 'Make sure Ollama is running.'],
    ['OLLAMA_TIMEOUT', 'The local AI model took too long to respond. Please try again.'],
    ['OLLAMA_MODEL_MISSING', 'Install it with: ollama pull llama3.2:3b'],
  ])('reports %s as a 503 with a helpful message', async (code, message) => {
    answerQuestion.mockRejectedValue(new OllamaError(code, message));

    const res = await post({ question: 'q' });

    expect(res.status).toBe(503);
    expect(res.body.error).toEqual({ code, message });
  });

  it('hides the details of unexpected errors', async () => {
    answerQuestion.mockRejectedValue(new Error('password authentication failed for user knowledge'));

    const res = await post({ question: 'q' });

    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/password|knowledge|stack/);
  });

  it('only accepts POST', async () => {
    expect((await request(app).get('/query?question=hi')).status).toBe(404);
  });
});
