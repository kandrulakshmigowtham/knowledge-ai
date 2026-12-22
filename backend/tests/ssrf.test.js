import http from 'node:http';
import { describe, it, expect } from 'vitest';
import { Agent, fetch as undiciFetch } from 'undici';
import {
  assertHostIsPublic,
  createSafeLookup,
  parseAndValidateUrl,
} from '../src/utils/ssrf.js';

describe('parseAndValidateUrl', () => {
  it('accepts a normal https URL and removes the fragment', () => {
    const url = parseAndValidateUrl('  https://example.com/docs?a=1#section ');
    expect(url.href).toBe('https://example.com/docs?a=1');
  });

  it.each([
    ['no scheme', 'example.com', 'INVALID_URL'],
    ['not a URL', 'not a url', 'INVALID_URL'],
    ['ftp scheme', 'ftp://example.com/file', 'INVALID_URL'],
    ['file scheme', 'file:///etc/passwd', 'INVALID_URL'],
    ['javascript scheme', 'javascript:alert(1)', 'INVALID_URL'],
    ['embedded credentials', 'http://user:pass@example.com/', 'INVALID_URL'],
    ['localhost', 'http://localhost:3001/health', 'URL_BLOCKED'],
    ['subdomain of localhost', 'http://app.localhost/', 'URL_BLOCKED'],
    ['.local name', 'http://printer.local/', 'URL_BLOCKED'],
    ['.internal name', 'http://db.internal/', 'URL_BLOCKED'],
    ['loopback IPv4', 'http://127.0.0.1/', 'URL_BLOCKED'],
    ['loopback as a decimal number', 'http://2130706433/', 'URL_BLOCKED'],
    ['loopback in hex form', 'http://0x7f.0.0.1/', 'URL_BLOCKED'],
    ['private 10.x', 'http://10.0.0.5/admin', 'URL_BLOCKED'],
    ['private 192.168.x', 'http://192.168.1.1/', 'URL_BLOCKED'],
    ['cloud metadata address', 'http://169.254.169.254/latest/meta-data/', 'URL_BLOCKED'],
    ['IPv6 loopback', 'http://[::1]/', 'URL_BLOCKED'],
    ['IPv4-mapped IPv6 loopback', 'http://[::ffff:127.0.0.1]/', 'URL_BLOCKED'],
    ['unspecified address', 'http://0.0.0.0/', 'URL_BLOCKED'],
  ])('rejects %s', (_name, raw, code) => {
    expect(() => parseAndValidateUrl(raw)).toThrowError(expect.objectContaining({ code, statusCode: 400 }));
  });
});

describe('assertHostIsPublic', () => {
  const resolveTo = (...addresses) => async () =>
    addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));

  it('accepts a host that resolves only to public addresses', async () => {
    await expect(assertHostIsPublic('example.com', resolveTo('93.184.216.34'))).resolves.toBeUndefined();
  });

  it('rejects a host that resolves to a private address', async () => {
    await expect(assertHostIsPublic('evil.test', resolveTo('10.0.0.5'))).rejects.toMatchObject({
      code: 'URL_BLOCKED',
    });
  });

  it('rejects a host if any one of its addresses is private', async () => {
    await expect(
      assertHostIsPublic('mixed.test', resolveTo('93.184.216.34', '127.0.0.1'))
    ).rejects.toMatchObject({ code: 'URL_BLOCKED' });
  });

  it('rejects an IP literal that is private without any DNS lookup', async () => {
    const neverCalled = async () => {
      throw new Error('DNS should not be used for an IP literal');
    };
    await expect(assertHostIsPublic('169.254.169.254', neverCalled)).rejects.toMatchObject({
      code: 'URL_BLOCKED',
    });
  });

  it('reports a host that does not exist', async () => {
    const notFound = async () => {
      throw Object.assign(new Error('not found'), { code: 'ENOTFOUND' });
    };
    await expect(assertHostIsPublic('nope.test', notFound)).rejects.toMatchObject({
      code: 'HOST_NOT_FOUND',
      statusCode: 502,
    });
  });
});

describe('createSafeLookup', () => {
  const run = (lookup, host, options = {}) =>
    new Promise((resolve) => {
      lookup(host, options, (err, address, family) => resolve({ err, address, family }));
    });
  const resolveTo = (...addresses) => async () =>
    addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));

  it('returns a public address', async () => {
    const result = await run(createSafeLookup(resolveTo('93.184.216.34')), 'example.com');
    expect(result.err).toBeNull();
    expect(result.address).toBe('93.184.216.34');
    expect(result.family).toBe(4);
  });

  it('returns every address when asked for all of them', async () => {
    const lookup = createSafeLookup(resolveTo('93.184.216.34', '2606:2800:220:1::1'));
    const result = await run(lookup, 'example.com', { all: true });
    expect(result.err).toBeNull();
    expect(result.address).toHaveLength(2);
  });

  it('blocks a private address with ESSRFBLOCKED', async () => {
    const result = await run(createSafeLookup(resolveTo('10.0.0.1')), 'evil.test');
    expect(result.err.code).toBe('ESSRFBLOCKED');
  });

  it('blocks when only one of several addresses is private', async () => {
    const result = await run(createSafeLookup(resolveTo('93.184.216.34', '127.0.0.1')), 'mixed.test');
    expect(result.err.code).toBe('ESSRFBLOCKED');
  });

  it('blocks when the host resolves to nothing', async () => {
    const result = await run(createSafeLookup(async () => []), 'empty.test');
    expect(result.err.code).toBe('ESSRFBLOCKED');
  });

  it('passes DNS errors through', async () => {
    const failing = async () => {
      throw Object.assign(new Error('dns failed'), { code: 'ENOTFOUND' });
    };
    const result = await run(createSafeLookup(failing), 'nope.test');
    expect(result.err.code).toBe('ENOTFOUND');
  });
});

describe('connection-time guard with a real socket', () => {
  it('stops the HTTP client from connecting to a host that resolves to loopback', async () => {
    let served = false;
    const server = http.createServer((req, res) => {
      served = true;
      res.end('internal secret');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();

    const agent = new Agent({ connect: { lookup: createSafeLookup() } });
    try {
      // "localhost" resolves to a loopback address, so the guard must refuse the connection.
      await expect(undiciFetch(`http://localhost:${port}/`, { dispatcher: agent })).rejects.toMatchObject({
        cause: { code: 'ESSRFBLOCKED' },
      });
      expect(served).toBe(false);
    } finally {
      await agent.close();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
