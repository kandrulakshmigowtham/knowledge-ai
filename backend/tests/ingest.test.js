import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

vi.mock('../src/repositories/knowledgeItems.repository.js', () => ({
  createItem: vi.fn(),
  findItemBySourceUrl: vi.fn(),
  listItems: vi.fn(),
  getItemById: vi.fn(),
}));
vi.mock('../src/services/urlFetcher.service.js', () => ({ fetchPage: vi.fn() }));

import * as repo from '../src/repositories/knowledgeItems.repository.js';
import { fetchPage } from '../src/services/urlFetcher.service.js';
import { AppError } from '../src/utils/AppError.js';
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

    expect(res.status).toBe(202);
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

  it('returns a generic 500 when the database fails', async () => {
    repo.createItem.mockRejectedValue(new Error('db exploded at 10.0.0.9'));

    const res = await request(app).post('/ingest').send({ type: 'note', content: 'hello' });

    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(res.body)).not.toContain('10.0.0.9');
  });
});

const PAGE_HTML = `<html lang="en"><head>
  <title>Example Domain Guide</title>
  <meta name="description" content="A short guide.">
</head><body>
  <nav>Menu Home About</nav>
  <main>
    <h1>Example Domain Guide</h1>
    <p>This domain is for use in illustrative examples in documents.</p>
    <p>You may use this domain without prior coordination.</p>
  </main>
  <footer>Copyright Example</footer>
</body></html>`;

function page(overrides = {}) {
  return {
    finalUrl: 'https://example.com/guide',
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: PAGE_HTML,
    ...overrides,
  };
}

describe('POST /ingest (url)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    repo.findItemBySourceUrl.mockResolvedValue(null);
  });

  it('fetches the page, extracts its text and stores it with metadata', async () => {
    fetchPage.mockResolvedValue(page());
    repo.createItem.mockResolvedValue({
      id: ID,
      title: 'Example Domain Guide',
      sourceType: 'url',
      status: 'pending',
    });

    const res = await request(app)
      .post('/ingest')
      .send({ type: 'url', url: '  https://example.com/guide#section ' });

    expect(res.status).toBe(202);
    expect(res.body.data).toEqual({
      id: ID,
      title: 'Example Domain Guide',
      sourceType: 'url',
      status: 'pending',
    });

    // The fragment is removed before the duplicate check and the fetch.
    expect(repo.findItemBySourceUrl).toHaveBeenCalledWith('https://example.com/guide');
    expect(fetchPage).toHaveBeenCalledWith('https://example.com/guide');

    const saved = repo.createItem.mock.calls[0][0];
    expect(saved).toMatchObject({
      title: 'Example Domain Guide',
      sourceType: 'url',
      sourceUrl: 'https://example.com/guide',
    });
    expect(saved.originalContent).toContain('illustrative examples');
    expect(saved.originalContent).not.toContain('Menu Home About');
    expect(saved.originalContent).not.toContain('Copyright');
    expect(saved.metadata).toMatchObject({
      finalUrl: 'https://example.com/guide',
      httpStatus: 200,
      description: 'A short guide.',
      language: 'en',
      truncated: false,
    });
  });

  it('uses the title the user typed instead of the page title', async () => {
    fetchPage.mockResolvedValue(page());
    repo.createItem.mockResolvedValue({ id: ID, title: 'Mine', sourceType: 'url', status: 'pending' });

    await request(app)
      .post('/ingest')
      .send({ type: 'url', url: 'https://example.com/guide', title: 'Mine' });

    expect(repo.createItem).toHaveBeenCalledWith(expect.objectContaining({ title: 'Mine' }));
  });

  it('returns 409 without fetching when the URL is already saved', async () => {
    repo.findItemBySourceUrl.mockResolvedValue({ id: ID });

    const res = await request(app).post('/ingest').send({ type: 'url', url: 'https://example.com/guide' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DUPLICATE_URL');
    expect(res.body.error.details).toEqual({ existingItemId: ID });
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it('returns 409 when the database unique index catches a concurrent duplicate', async () => {
    fetchPage.mockResolvedValue(page());
    repo.createItem.mockRejectedValue(Object.assign(new Error('duplicate key'), { code: '23505' }));

    const res = await request(app).post('/ingest').send({ type: 'url', url: 'https://example.com/guide' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DUPLICATE_URL');
  });

  it.each([
    ['a URL without a scheme', 'example.com', 'INVALID_URL'],
    ['an ftp URL', 'ftp://example.com/file', 'INVALID_URL'],
    ['a javascript URL', 'javascript:alert(1)', 'INVALID_URL'],
    ['embedded credentials', 'http://user:pass@example.com/', 'INVALID_URL'],
    ['localhost', 'http://localhost:3001/health', 'URL_BLOCKED'],
    ['a loopback IP', 'http://127.0.0.1/', 'URL_BLOCKED'],
    ['a decimal-encoded loopback IP', 'http://2130706433/', 'URL_BLOCKED'],
    ['an IPv6 loopback', 'http://[::1]/', 'URL_BLOCKED'],
    ['the cloud metadata address', 'http://169.254.169.254/latest/meta-data/', 'URL_BLOCKED'],
    ['a private network address', 'http://192.168.1.10/router', 'URL_BLOCKED'],
  ])('rejects %s with 400 before fetching anything', async (_name, url, code) => {
    const res = await request(app).post('/ingest').send({ type: 'url', url });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(code);
    expect(fetchPage).not.toHaveBeenCalled();
    expect(repo.createItem).not.toHaveBeenCalled();
  });

  it('passes fetch failures through as clear errors and stores nothing', async () => {
    fetchPage.mockRejectedValue(new AppError(502, 'FETCH_FAILED', 'The website responded with HTTP 404'));

    const res = await request(app).post('/ingest').send({ type: 'url', url: 'https://example.com/gone' });

    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('FETCH_FAILED');
    expect(repo.createItem).not.toHaveBeenCalled();
  });

  it('returns 422 when the page has no readable text', async () => {
    fetchPage.mockResolvedValue(
      page({ body: '<html><body><div id="app"></div><script>render()</script></body></html>' })
    );

    const res = await request(app).post('/ingest').send({ type: 'url', url: 'https://example.com/spa' });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('NO_CONTENT');
    expect(repo.createItem).not.toHaveBeenCalled();
  });
});
