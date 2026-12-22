import { describe, it, expect, vi } from 'vitest';
import { limits } from '../src/config/limits.js';
import { fetchPage } from '../src/services/urlFetcher.service.js';

const publicResolver = async () => [{ address: '93.184.216.34', family: 4 }];

const htmlResponse = (body = '<p>hello</p>') =>
  new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });

const redirectResponse = (location, status = 302) =>
  new Response(null, { status, headers: { location } });

function deps(fetchImpl, resolveHost = publicResolver) {
  return { fetchImpl, resolveHost, dispatcher: {} };
}

describe('fetchPage', () => {
  it('returns the page body, final URL and content type', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(htmlResponse('<p>hi</p>'));

    const page = await fetchPage('https://example.com/a#frag', deps(fetchImpl));

    expect(page).toMatchObject({
      finalUrl: 'https://example.com/a',
      status: 200,
      body: '<p>hi</p>',
    });
    expect(page.contentType).toContain('text/html');
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://example.com/a',
      expect.objectContaining({ redirect: 'manual', method: 'GET' })
    );
  });

  it('follows a relative redirect', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(redirectResponse('/b'))
      .mockResolvedValueOnce(htmlResponse('<p>second</p>'));

    const page = await fetchPage('https://example.com/a', deps(fetchImpl));

    expect(page.finalUrl).toBe('https://example.com/b');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('decodes the body using the charset from the Content-Type header', async () => {
    const response = new Response(Buffer.from('café', 'latin1'), {
      status: 200,
      headers: { 'content-type': 'text/html; charset=iso-8859-1' },
    });
    const fetchImpl = vi.fn().mockResolvedValueOnce(response);

    const page = await fetchPage('https://example.com/', deps(fetchImpl));

    expect(page.body).toBe('café');
  });

  describe('SSRF protection', () => {
    it('refuses a private URL without making any request', async () => {
      const fetchImpl = vi.fn();

      await expect(fetchPage('http://127.0.0.1:3001/health', deps(fetchImpl))).rejects.toMatchObject({
        code: 'URL_BLOCKED',
      });
      expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('refuses a host name that resolves to a private address', async () => {
      const fetchImpl = vi.fn();
      const resolveHost = async () => [{ address: '10.0.0.5', family: 4 }];

      await expect(fetchPage('https://sneaky.example.com/', deps(fetchImpl, resolveHost))).rejects.toMatchObject({
        code: 'URL_BLOCKED',
      });
      expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('refuses a redirect to a private IP address (cloud metadata)', async () => {
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(redirectResponse('http://169.254.169.254/latest/meta-data/'));

      await expect(fetchPage('https://example.com/', deps(fetchImpl))).rejects.toMatchObject({
        code: 'URL_BLOCKED',
      });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('refuses a redirect to a host name that resolves to a private address', async () => {
      const resolveHost = async (host) =>
        host === 'evil.test'
          ? [{ address: '192.168.0.10', family: 4 }]
          : [{ address: '93.184.216.34', family: 4 }];
      const fetchImpl = vi.fn().mockResolvedValueOnce(redirectResponse('http://evil.test/internal'));

      await expect(fetchPage('https://example.com/', deps(fetchImpl, resolveHost))).rejects.toMatchObject({
        code: 'URL_BLOCKED',
      });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('refuses a redirect to a non-http scheme', async () => {
      const fetchImpl = vi.fn().mockResolvedValueOnce(redirectResponse('file:///etc/passwd'));

      await expect(fetchPage('https://example.com/', deps(fetchImpl))).rejects.toMatchObject({
        code: 'INVALID_URL',
      });
    });

    it('maps a connection-time block from the HTTP client to URL_BLOCKED', async () => {
      const blocked = new TypeError('fetch failed', { cause: { code: 'ESSRFBLOCKED' } });
      const fetchImpl = vi.fn().mockRejectedValueOnce(blocked);

      await expect(fetchPage('https://example.com/', deps(fetchImpl))).rejects.toMatchObject({
        code: 'URL_BLOCKED',
        statusCode: 400,
      });
    });
  });

  describe('failures', () => {
    it('stops after too many redirects', async () => {
      const fetchImpl = vi.fn().mockImplementation(async () => redirectResponse('/loop'));

      await expect(fetchPage('https://example.com/loop', deps(fetchImpl))).rejects.toMatchObject({
        code: 'TOO_MANY_REDIRECTS',
      });
      expect(fetchImpl).toHaveBeenCalledTimes(limits.fetchMaxRedirects + 1);
    });

    it('rejects a redirect without a Location header', async () => {
      const fetchImpl = vi.fn().mockResolvedValueOnce(new Response(null, { status: 302 }));

      await expect(fetchPage('https://example.com/', deps(fetchImpl))).rejects.toMatchObject({
        code: 'FETCH_FAILED',
      });
    });

    it('reports an HTTP error status from the website', async () => {
      const fetchImpl = vi.fn().mockResolvedValueOnce(new Response('nope', { status: 404 }));

      await expect(fetchPage('https://example.com/missing', deps(fetchImpl))).rejects.toMatchObject({
        code: 'FETCH_FAILED',
        statusCode: 502,
        message: expect.stringContaining('404'),
      });
    });

    it('rejects content types that are not web pages or text', async () => {
      const pdf = new Response('%PDF-1.4', { status: 200, headers: { 'content-type': 'application/pdf' } });
      const fetchImpl = vi.fn().mockResolvedValueOnce(pdf);

      await expect(fetchPage('https://example.com/file.pdf', deps(fetchImpl))).rejects.toMatchObject({
        code: 'UNSUPPORTED_CONTENT_TYPE',
        statusCode: 422,
      });
    });

    it('rejects a response whose declared size is too large', async () => {
      const big = new Response('x', {
        status: 200,
        headers: { 'content-type': 'text/html', 'content-length': String(limits.fetchMaxBytes + 1) },
      });
      const fetchImpl = vi.fn().mockResolvedValueOnce(big);

      await expect(fetchPage('https://example.com/', deps(fetchImpl))).rejects.toMatchObject({
        code: 'CONTENT_TOO_LARGE',
      });
    });

    it('stops downloading a body that grows past the limit without declaring a size', async () => {
      const huge = new Response('a'.repeat(limits.fetchMaxBytes + 1024), {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
      const fetchImpl = vi.fn().mockResolvedValueOnce(huge);

      await expect(fetchPage('https://example.com/', deps(fetchImpl))).rejects.toMatchObject({
        code: 'CONTENT_TOO_LARGE',
      });
    });

    it('maps a timeout to FETCH_TIMEOUT', async () => {
      const timeout = Object.assign(new Error('timed out'), { name: 'TimeoutError' });
      const fetchImpl = vi.fn().mockRejectedValueOnce(timeout);

      await expect(fetchPage('https://example.com/', deps(fetchImpl))).rejects.toMatchObject({
        code: 'FETCH_TIMEOUT',
        statusCode: 504,
      });
    });

    it('maps a DNS failure to HOST_NOT_FOUND', async () => {
      const dnsFailure = new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } });
      const fetchImpl = vi.fn().mockRejectedValueOnce(dnsFailure);

      await expect(fetchPage('https://example.com/', deps(fetchImpl))).rejects.toMatchObject({
        code: 'HOST_NOT_FOUND',
      });
    });

    it('hides unknown network errors behind a generic message', async () => {
      const odd = new TypeError('fetch failed', { cause: { code: 'ECONNRESET', message: 'secret detail' } });
      const fetchImpl = vi.fn().mockRejectedValueOnce(odd);

      const error = await fetchPage('https://example.com/', deps(fetchImpl)).catch((err) => err);

      expect(error).toMatchObject({ code: 'FETCH_FAILED', statusCode: 502 });
      expect(error.message).not.toContain('secret detail');
    });
  });
});
