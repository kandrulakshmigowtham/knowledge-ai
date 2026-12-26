// End-to-end check of a RUNNING system: the backend, PostgreSQL with pgvector and Ollama.
//
//   1. start Docker, Ollama and the backend (npm run dev)
//   2. npm run e2e
//
// It saves one note, waits until it has been embedded, searches and asks questions about it,
// checks the error responses, then deletes everything it created. It talks to the backend over
// HTTP only, exactly like the frontend does, and exits with code 1 if any check fails.
//
// Settings (all optional):
//   E2E_API_URL      backend address              default http://localhost:3001
//   E2E_TIMEOUT_MS   wait for embedding to finish  default 180000
//   E2E_URL          a public web page to also save and re-save (checks fetching and duplicates)

import http from 'node:http';

const API = (process.env.E2E_API_URL || 'http://localhost:3001').replace(/\/+$/, '');
const TIMEOUT_MS = Number(process.env.E2E_TIMEOUT_MS || 180000);
const PAGE_URL = process.env.E2E_URL || '';

// The test note, the question that it answers and a question it cannot answer.
// They can be replaced, for example to run against a stand-in AI server.
const STAMP = Date.now();
const TITLE = `E2E check ${STAMP}`;
const NOTE =
  process.env.E2E_NOTE ||
  'The office coffee machine on floor 4 is called Brewster. It was installed in 2019 and is cleaned every Friday by the facilities team.';
const QUESTION = process.env.E2E_QUESTION || 'What is the office coffee machine on floor 4 called?';
const FACT = process.env.E2E_FACT || 'Brewster';
const UNRELATED = process.env.E2E_UNRELATED || 'How do I bake sourdough bread?';

const results = [];
const created = [];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function call(method, path, body, { timeout = 30000 } = {}) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // not JSON
  }
  return { status: response.status, json, text };
}

async function check(name, fn) {
  const started = Date.now();
  try {
    const note = await fn();
    results.push({ name, ok: true });
    console.log(`  PASS  ${name} (${((Date.now() - started) / 1000).toFixed(1)}s)${note ? `  - ${note}` : ''}`);
    return true;
  } catch (err) {
    results.push({ name, ok: false });
    console.log(`  FAIL  ${name}\n        ${err.message}`);
    return false;
  }
}

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

// Error responses must be { error: { code, message } } and must never leak internals.
function expectCleanError(res, status, code) {
  expect(res.status === status, `expected HTTP ${status}, got ${res.status}: ${res.text.slice(0, 200)}`);
  expect(res.json?.error?.code === code, `expected error code ${code}, got ${res.json?.error?.code}`);
  expect(typeof res.json.error.message === 'string', 'error has no message');
  expect(!/stack|node_modules|\bat .*\(.*:\d+:\d+\)/i.test(res.text), 'the error response leaks internal details');
}

async function waitUntilProcessed(id) {
  const deadline = Date.now() + TIMEOUT_MS;
  let last = 'pending';
  while (Date.now() < deadline) {
    const res = await call('GET', `/items/${id}`);
    expect(res.status === 200, `GET /items/${id} returned ${res.status}`);
    last = res.json.data.status;
    if (last === 'completed') return res.json.data;
    if (last === 'failed') throw new Error(`processing failed: ${res.json.data.errorMessage}`);
    await sleep(1000);
  }
  throw new Error(`still "${last}" after ${TIMEOUT_MS / 1000}s. Is Ollama running and the backend worker enabled?`);
}

async function cleanup() {
  for (const id of created) {
    try {
      await call('DELETE', `/items/${id}`);
    } catch {
      console.log(`  (could not delete item ${id}, remove it from the library by hand)`);
    }
  }
}

async function main() {
  console.log(`End-to-end check against ${API}\n`);

  // --- the system is up ---------------------------------------------------------------------
  const up = await check('backend and database are healthy', async () => {
    const res = await call('GET', '/health');
    expect(res.status === 200, `GET /health returned ${res.status}`);
    expect(res.json?.data?.database === 'up', `database is "${res.json?.data?.database}"`);
  });
  if (!up) {
    console.log('\nThe backend is not reachable, so nothing else can be checked. Start it with: npm run dev');
    return;
  }

  const aiReady = await check('Ollama is running with both models', async () => {
    const res = await call('GET', '/health/ai');
    const ai = res.json?.data;
    expect(res.status === 200, `GET /health/ai returned ${res.status}`);
    expect(ai?.status === 'ready', `status is "${ai?.status}". Start Ollama / run: ollama pull ${ai?.models?.embedding?.name} and ollama pull ${ai?.models?.chat?.name}`);
  });

  // --- bad requests are refused cleanly -------------------------------------------------------
  await check('an empty note is refused (400)', async () => {
    expectCleanError(await call('POST', '/ingest', { type: 'note', content: '   ' }), 400, 'VALIDATION_ERROR');
  });
  await check('invalid JSON is refused (400)', async () => {
    expectCleanError(await call('POST', '/ingest', '{ not json'), 400, 'INVALID_JSON');
  });
  await check('an oversized note is refused (400)', async () => {
    const res = await call('POST', '/ingest', { type: 'note', content: 'a'.repeat(50001) });
    expectCleanError(res, 400, 'VALIDATION_ERROR');
  });
  await check('an address pointing at this computer is blocked (SSRF)', async () => {
    expectCleanError(await call('POST', '/ingest', { type: 'url', url: `${API}/health` }), 400, 'URL_BLOCKED');
  });
  await check('a cloud metadata address is blocked (SSRF)', async () => {
    expectCleanError(await call('POST', '/ingest', { type: 'url', url: 'http://169.254.169.254/latest/meta-data/' }), 400, 'URL_BLOCKED');
  });
  await check('a non-http address is refused', async () => {
    const res = await call('POST', '/ingest', { type: 'url', url: 'file:///etc/passwd' });
    expect(res.status === 400, `expected 400, got ${res.status}`);
    expect(res.json?.error?.code, 'no error code');
  });
  await check('an empty question is refused (400)', async () => {
    expectCleanError(await call('POST', '/query', { question: '' }), 400, 'VALIDATION_ERROR');
  });
  await check('security headers are set and the framework is not advertised', async () => {
    const res = await fetch(`${API}/health`);
    expect(!res.headers.get('x-powered-by'), 'X-Powered-By is present');
    expect(res.headers.get('x-content-type-options') === 'nosniff', 'X-Content-Type-Options is missing');
    expect(res.headers.get('content-security-policy'), 'Content-Security-Policy is missing');
    expect(res.headers.get('x-request-id'), 'X-Request-Id is missing');
  });
  await check('another website is not allowed to read the API (CORS)', async () => {
    const res = await fetch(`${API}/health`, { headers: { Origin: 'http://evil.example' } });
    const allowed = res.headers.get('access-control-allow-origin');
    expect(allowed !== 'http://evil.example' && allowed !== '*', `the API allows ${allowed}`);
  });
  await check('a request that names another website in its Host header is refused (DNS rebinding)', async () => {
    // fetch() does not let a script choose the Host header, so this uses the http module.
    const url = new URL(API);
    const result = await new Promise((resolve, reject) => {
      const req = http.request(
        { hostname: url.hostname, port: url.port || 80, path: '/items', headers: { Host: 'evil.example' } },
        (res) => {
          let text = '';
          res.on('data', (chunk) => (text += chunk));
          res.on('end', () => resolve({ status: res.statusCode, text }));
        }
      );
      req.on('error', reject);
      req.end();
    });
    expect(result.status === 403, `expected 403, got ${result.status}`);
    expect(JSON.parse(result.text).error.code === 'HOST_NOT_ALLOWED', `unexpected body ${result.text}`);
  });
  await check('a request body over the size limit is refused (413)', async () => {
    const res = await call('POST', '/ingest', { type: 'note', content: 'a'.repeat(1300000) });
    expectCleanError(res, 413, 'PAYLOAD_TOO_LARGE');
  });
  await check('an unknown route gives a clean 404', async () => {
    expectCleanError(await call('GET', '/definitely-not-a-route'), 404, 'NOT_FOUND');
  });
  await check('an unknown item gives a clean 404', async () => {
    expectCleanError(await call('GET', '/items/00000000-0000-4000-8000-000000000000'), 404, 'NOT_FOUND');
  });

  if (!aiReady) {
    console.log('\nThe checks that need Ollama were skipped. Fix the problem above and run again.');
    return;
  }

  // --- a note goes all the way through ----------------------------------------------------------
  let id = null;
  await check('a note is accepted (202) and queued', async () => {
    const res = await call('POST', '/ingest', { type: 'note', title: TITLE, content: NOTE });
    expect(res.status === 202, `expected 202, got ${res.status}: ${res.text.slice(0, 200)}`);
    id = res.json.data.id;
    created.push(id);
    expect(['pending', 'processing', 'completed'].includes(res.json.data.status), `status ${res.json.data.status}`);
  });
  if (!id) return;

  let item = null;
  await check('the note is chunked and embedded (status becomes completed)', async () => {
    item = await waitUntilProcessed(id);
  });
  if (!item) return;

  await check('the saved item has its text and at least one chunk', async () => {
    expect(item.originalContent === NOTE, 'the saved text differs from what was sent');
    expect(item.chunkCount >= 1, `chunkCount is ${item.chunkCount}`);
    expect(item.title === TITLE, `title is "${item.title}"`);
  });

  await check('the library can find it by title', async () => {
    const res = await call('GET', `/items?q=${encodeURIComponent(String(STAMP))}&limit=5`);
    expect(res.status === 200, `status ${res.status}`);
    expect(res.json.data.some((entry) => entry.id === id), 'the item is not in the filtered list');
  });

  await check('statistics count the chunks as searchable', async () => {
    const res = await call('GET', '/stats');
    expect(res.status === 200, `status ${res.status}`);
    expect(res.json.data.items.total >= 1, 'no items counted');
    expect(res.json.data.chunks.embedded >= item.chunkCount, 'embedded chunks are fewer than this item\'s chunks');
  });

  // --- search ----------------------------------------------------------------------------------------
  await check('semantic search finds the note for a related question', async () => {
    const res = await call('POST', '/search', { query: QUESTION, limit: 5 }, { timeout: 60000 });
    expect(res.status === 200, `status ${res.status}: ${res.text.slice(0, 200)}`);
    const hit = res.json.data.find((match) => match.itemId === id);
    expect(hit, `the note was not returned. Results: ${res.json.data.length}`);
    expect(hit.score >= res.json.meta.minScore, `score ${hit.score} is below the threshold`);
    return `score ${hit.score}`;
  });

  await check('semantic search does not return the note for an unrelated question', async () => {
    const res = await call('POST', '/search', { query: UNRELATED, limit: 5 }, { timeout: 60000 });
    expect(res.status === 200, `status ${res.status}`);
    expect(!res.json.data.some((match) => match.itemId === id), 'the unrelated question matched the note');
  });

  // --- question answering --------------------------------------------------------------------------
  await check('a related question is answered with a cited source', async () => {
    const res = await call('POST', '/query', { question: QUESTION }, { timeout: 240000 });
    expect(res.status === 200, `status ${res.status}: ${res.text.slice(0, 300)}`);
    const { answer, answered, sources } = res.json.data;
    expect(answered === true, `answered is false. The model said: ${answer}`);
    const source = sources.find((entry) => entry.itemId === id);
    expect(source, 'the note is not among the sources');
    expect(sources.some((entry) => entry.cited), 'the answer cites no source');
    expect(source.snippet.length > 0, 'the source has no snippet');
    return `answer: "${answer.replace(/\s+/g, ' ').slice(0, 90)}"`;
  });

  await check(`the answer actually contains the fact ("${FACT}")`, async () => {
    const res = await call('POST', '/query', { question: QUESTION }, { timeout: 240000 });
    expect(res.status === 200, `status ${res.status}`);
    expect(res.json.data.answer.toLowerCase().includes(FACT.toLowerCase()), `answer was: ${res.json.data.answer}`);
  });

  await check('an unrelated question is not answered (no invented answer)', async () => {
    const res = await call('POST', '/query', { question: UNRELATED }, { timeout: 240000 });
    expect(res.status === 200, `status ${res.status}`);
    expect(res.json.data.answered === false, `it was answered: ${res.json.data.answer}`);
    expect(res.json.data.sources.length === 0, 'it returned sources');
  });

  // --- optional: a real web page -----------------------------------------------------------------------
  if (PAGE_URL) {
    let pageId = null;
    let alreadySaved = false;
    await check(`the web page ${PAGE_URL} is saved and processed`, async () => {
      const res = await call('POST', '/ingest', { type: 'url', url: PAGE_URL }, { timeout: 60000 });
      if (res.status === 409 && res.json?.error?.code === 'DUPLICATE_URL') {
        // Saved earlier by the user. It is theirs, so it is checked but never deleted.
        alreadySaved = true;
        pageId = res.json.error.details.existingItemId;
      } else {
        expect(res.status === 202, `expected 202, got ${res.status}: ${res.text.slice(0, 200)}`);
        pageId = res.json.data.id;
        created.push(pageId);
      }
      const page = await waitUntilProcessed(pageId);
      expect(page.chunkCount >= 1, 'no chunks');
      expect(page.sourceUrl, 'no source address saved');
      return alreadySaved ? 'it was already in the library, so it was checked and left in place' : 'fetched, chunked and embedded';
    });
    if (pageId) {
      await check('saving the same web page again is reported as a duplicate (409)', async () => {
        const res = await call('POST', '/ingest', { type: 'url', url: PAGE_URL }, { timeout: 60000 });
        expectCleanError(res, 409, 'DUPLICATE_URL');
        expect(res.json.error.details?.existingItemId === pageId, 'the duplicate does not point at the existing item');
      });
    }
  } else {
    console.log('  SKIP  web page checks (set E2E_URL=https://en.wikipedia.org/wiki/PostgreSQL to include them)');
  }

  // --- deleting removes everything ----------------------------------------------------------------------
  await check('deleting the note removes it and its search results', async () => {
    const del = await call('DELETE', `/items/${id}`);
    expect(del.status === 204, `DELETE returned ${del.status}`);
    created.splice(created.indexOf(id), 1);
    expectCleanError(await call('GET', `/items/${id}`), 404, 'NOT_FOUND');
    const search = await call('POST', '/search', { query: QUESTION, limit: 5 }, { timeout: 60000 });
    expect(!search.json.data.some((match) => match.itemId === id), 'search still returns the deleted note');
  });
}

try {
  await main();
} catch (err) {
  results.push({ name: 'unexpected error', ok: false });
  console.log(`\nUnexpected error: ${err.message}`);
} finally {
  await cleanup();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} of ${results.length} checks passed${failed ? `, ${failed} FAILED` : ''}.`);
process.exit(failed ? 1 : 0);
