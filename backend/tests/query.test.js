import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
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

    expect(answerQuestion).toHaveBeenCalledWith('spaced out', {
      limit: limits.queryContextChunks,
      signal: expect.any(AbortSignal),
    });
  });

  it('passes a custom number of sources', async () => {
    await post({ question: 'q', limit: 3 });

    expect(answerQuestion).toHaveBeenCalledWith('q', { limit: 3, signal: expect.any(AbortSignal) });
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

describe('POST /query: leaving early and being busy', () => {
  let server;
  let base;

  beforeEach(async () => {
    vi.resetAllMocks();
    server = await new Promise((resolve) => {
      const instance = createApp().listen(0, () => resolve(instance));
    });
    base = `http://127.0.0.1:${server.address().port}`;
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const ask = (signal) =>
    fetch(`${base}/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'slow question' }),
      signal,
    });

  // A model call that never finishes by itself, but notices when it is cancelled.
  function hangUntilCancelled() {
    let seenSignal;
    let started;
    const startedPromise = new Promise((resolve) => (started = resolve));
    answerQuestion.mockImplementation((_question, { signal }) => {
      seenSignal = signal;
      started();
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('cancelled')));
      });
    });
    return { started: startedPromise, signal: () => seenSignal };
  }

  it('cancels the model call when the client disconnects', async () => {
    const call = hangUntilCancelled();
    const controller = new AbortController();
    const pending = ask(controller.signal).catch(() => 'aborted');

    await call.started;
    expect(call.signal().aborted).toBe(false);
    controller.abort();
    await pending;

    await vi.waitFor(() => expect(call.signal().aborted).toBe(true));
  });

  it('does not cancel anything when the answer is delivered', async () => {
    let seenSignal;
    answerQuestion.mockImplementation(async (_q, { signal }) => {
      seenSignal = signal;
      return { answer: 'ok [1].', answered: true, sources: [] };
    });

    const res = await ask();
    await res.json();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(res.status).toBe(200);
    expect(seenSignal.aborted).toBe(false);
  });

  it('turns away a third question while two are still running, and accepts one again afterwards', async () => {
    const waiting = [];
    answerQuestion.mockImplementation(() => new Promise((resolve) => waiting.push(resolve)));
    const done = { answer: 'ok [1].', answered: true, sources: [] };

    const first = ask();
    const second = ask();
    await vi.waitFor(() => expect(waiting).toHaveLength(2));

    const third = await ask();
    const body = await third.json();
    expect(third.status).toBe(429);
    expect(body.error.code).toBe('ASSISTANT_BUSY');
    expect(JSON.stringify(body)).not.toMatch(/stack|node_modules/);

    waiting[0](done);
    expect((await first).status).toBe(200);

    answerQuestion.mockResolvedValue(done);
    const fourth = await ask();
    expect(fourth.status).toBe(200);

    waiting[1](done);
    await second;
  });

  it('frees the place of a question that the client abandoned', async () => {
    hangUntilCancelled();
    const controllers = [new AbortController(), new AbortController()];
    const pending = controllers.map((c) => ask(c.signal).catch(() => 'aborted'));
    await vi.waitFor(() => expect(answerQuestion).toHaveBeenCalledTimes(2));

    controllers.forEach((c) => c.abort());
    await Promise.all(pending);
    answerQuestion.mockResolvedValue({ answer: 'ok [1].', answered: true, sources: [] });

    await vi.waitFor(async () => expect((await ask()).status).toBe(200));
  });

  it('does not count a request that fails validation', async () => {
    for (let i = 0; i < 5; i += 1) {
      const res = await fetch(`${base}/query`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: '' }),
      });
      expect(res.status).toBe(400);
    }
    answerQuestion.mockResolvedValue({ answer: 'ok [1].', answered: true, sources: [] });

    expect((await ask()).status).toBe(200);
  });
});

