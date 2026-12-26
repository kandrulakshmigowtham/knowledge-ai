import { describe, it, expect, vi } from 'vitest';
import { createOllamaClient, hasModel, OllamaError } from '../src/clients/ollama.client.js';

const json = (body, status = 200) =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body });

function clientWith(fetchImpl) {
  return createOllamaClient({ baseUrl: 'http://ollama.test:11434/', fetchImpl, timeoutMs: 5000 });
}

const failure = (promise) => promise.then(() => null, (err) => err);

describe('hasModel', () => {
  it('matches a model pulled without a tag against its :latest name', () => {
    expect(hasModel(['nomic-embed-text:latest'], 'nomic-embed-text')).toBe(true);
  });

  it('needs the exact tag when one is given', () => {
    expect(hasModel(['llama3.2:3b', 'llama3.2:1b'], 'llama3.2:3b')).toBe(true);
    expect(hasModel(['llama3.2:1b'], 'llama3.2:3b')).toBe(false);
    expect(hasModel(['llama3.2:3b'], 'llama3.2')).toBe(false); // that asks for :latest
  });

  it('is false when nothing is installed', () => {
    expect(hasModel([], 'nomic-embed-text')).toBe(false);
  });
});

describe('ollama client: requests', () => {
  it('reads the version', async () => {
    const fetchImpl = vi.fn(() => json({ version: '0.12.3' }));
    expect(await clientWith(fetchImpl).getVersion()).toBe('0.12.3');
    expect(fetchImpl.mock.calls[0][0]).toBe('http://ollama.test:11434/api/version');
  });

  it('lists installed model names', async () => {
    const fetchImpl = vi.fn(() =>
      json({ models: [{ name: 'llama3.2:3b' }, { name: 'nomic-embed-text:latest' }] })
    );
    expect(await clientWith(fetchImpl).listModels()).toEqual(['llama3.2:3b', 'nomic-embed-text:latest']);
  });

  it('sends texts to /api/embed and returns the vectors in order', async () => {
    const fetchImpl = vi.fn(() => json({ embeddings: [[0.1, 0.2], [0.3, 0.4]] }));

    const vectors = await clientWith(fetchImpl).embed('nomic-embed-text', ['a', 'b']);

    expect(vectors).toEqual([[0.1, 0.2], [0.3, 0.4]]);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('http://ollama.test:11434/api/embed');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ model: 'nomic-embed-text', input: ['a', 'b'] });
  });

  it('accepts a single text for embed', async () => {
    const fetchImpl = vi.fn(() => json({ embeddings: [[1, 2, 3]] }));
    expect(await clientWith(fetchImpl).embed('m', 'one text')).toEqual([[1, 2, 3]]);
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).input).toEqual(['one text']);
  });

  it('sends chat messages without streaming and returns the reply text', async () => {
    const fetchImpl = vi.fn(() => json({ message: { role: 'assistant', content: 'ready' } }));

    const reply = await clientWith(fetchImpl).chat(
      'llama3.2:3b',
      [{ role: 'user', content: 'hi' }],
      { options: { temperature: 0 } }
    );

    expect(reply).toBe('ready');
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({
      model: 'llama3.2:3b',
      messages: [{ role: 'user', content: 'hi' }],
      stream: false,
      options: { temperature: 0 },
    });
  });
});

describe('ollama client: cancelling', () => {
  // A fetch that never answers, but rejects the way the real one does when its signal fires.
  function hangingFetch() {
    return vi.fn((_url, { signal }) =>
      new Promise((_resolve, reject) => {
        if (signal.aborted) return reject(signal.reason); // the real fetch does the same
        signal.addEventListener('abort', () => reject(signal.reason));
      })
    );
  }

  it('passes a signal to fetch that follows the caller', async () => {
    const fetchImpl = hangingFetch();
    const controller = new AbortController();
    const pending = failure(clientWith(fetchImpl).chat('m', [], { signal: controller.signal }));

    expect(fetchImpl.mock.calls[0][1].signal.aborted).toBe(false);
    controller.abort();
    const error = await pending;

    expect(fetchImpl.mock.calls[0][1].signal.aborted).toBe(true);
    expect(error).toBeInstanceOf(OllamaError);
    expect(error.code).toBe('OLLAMA_CANCELLED');
  });

  it('does not call a cancelled request a timeout', async () => {
    const controller = new AbortController();
    controller.abort();

    const error = await failure(clientWith(hangingFetch()).chat('m', [], { signal: controller.signal }));

    expect(error.code).toBe('OLLAMA_CANCELLED');
  });

  it('still reports a timeout as a timeout when a signal is given', async () => {
    const client = createOllamaClient({ baseUrl: 'http://ollama.test', fetchImpl: hangingFetch(), timeoutMs: 20 });

    const error = await failure(client.chat('m', [], { signal: new AbortController().signal }));

    expect(error.code).toBe('OLLAMA_TIMEOUT');
  });

  it('works without a signal as before', async () => {
    const fetchImpl = vi.fn(() => json({ message: { content: 'hi' } }));

    expect(await clientWith(fetchImpl).chat('m', [])).toBe('hi');
  });
});

describe('ollama client: errors', () => {
  it('reports Ollama as unavailable when the connection fails', async () => {
    const fetchImpl = vi.fn(() => Promise.reject(new TypeError('fetch failed')));

    const err = await failure(clientWith(fetchImpl).listModels());

    expect(err).toBeInstanceOf(OllamaError);
    expect(err.code).toBe('OLLAMA_UNAVAILABLE');
    expect(err.statusCode).toBe(503);
    expect(err.message).toMatch(/Make sure Ollama is running/);
  });

  it('does not leak the address or the underlying error', async () => {
    const fetchImpl = vi.fn(() => Promise.reject(new Error('connect ECONNREFUSED 127.0.0.1:11434')));

    const err = await failure(clientWith(fetchImpl).listModels());

    expect(err.message).not.toMatch(/127\.0\.0\.1|11434|ECONNREFUSED/);
  });

  it.each(['TimeoutError', 'AbortError'])('reports a %s as a timeout', async (name) => {
    const timeout = Object.assign(new Error('aborted'), { name });
    const fetchImpl = vi.fn(() => Promise.reject(timeout));

    const err = await failure(clientWith(fetchImpl).embed('m', ['x']));

    expect(err.code).toBe('OLLAMA_TIMEOUT');
  });

  it('tells the user how to install a missing model', async () => {
    const fetchImpl = vi.fn(() => json({ error: 'model "nomic-embed-text" not found' }, 404));

    const err = await failure(clientWith(fetchImpl).embed('nomic-embed-text', ['x']));

    expect(err.code).toBe('OLLAMA_MODEL_MISSING');
    expect(err.message).toContain('ollama pull nomic-embed-text');
  });

  it('treats other HTTP errors as a bad response without exposing the body', async () => {
    const fetchImpl = vi.fn(() => json({ error: 'internal secret detail' }, 500));

    const err = await failure(clientWith(fetchImpl).chat('m', []));

    expect(err.code).toBe('OLLAMA_BAD_RESPONSE');
    expect(err.message).toContain('500');
    expect(err.message).not.toContain('secret');
  });

  it('rejects a response that is not JSON', async () => {
    const fetchImpl = vi.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('Unexpected token');
        },
      })
    );

    expect((await failure(clientWith(fetchImpl).getVersion())).code).toBe('OLLAMA_BAD_RESPONSE');
  });

  it.each([
    ['no embeddings field', {}],
    ['fewer vectors than texts', { embeddings: [[1, 2]] }],
    ['an empty vector', { embeddings: [[], [1]] }],
    ['a vector with non-numbers', { embeddings: [['a'], [1]] }],
  ])('rejects invalid embeddings: %s', async (_name, body) => {
    const fetchImpl = vi.fn(() => json(body));

    const err = await failure(clientWith(fetchImpl).embed('m', ['a', 'b']));

    expect(err.code).toBe('OLLAMA_BAD_RESPONSE');
  });

  it.each([
    ['a missing message', {}],
    ['non-text content', { message: { content: 42 } }],
  ])('rejects an invalid chat reply: %s', async (_name, body) => {
    const err = await failure(clientWith(vi.fn(() => json(body))).chat('m', []));
    expect(err.code).toBe('OLLAMA_BAD_RESPONSE');
  });

  it('rejects an unexpected model list', async () => {
    const err = await failure(clientWith(vi.fn(() => json({ models: 'nope' }))).listModels());
    expect(err.code).toBe('OLLAMA_BAD_RESPONSE');
  });
});
