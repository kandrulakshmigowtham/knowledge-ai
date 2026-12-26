import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { hostGuard, hostnameOf } from '../src/middleware/hostGuard.js';
import { createApp } from '../src/app.js';

describe('hostnameOf', () => {
  it.each([
    ['localhost:3001', 'localhost'],
    ['LOCALHOST', 'localhost'],
    ['127.0.0.1:3001', '127.0.0.1'],
    ['[::1]:3001', '[::1]'],
    ['[::1]', '[::1]'],
    ['  example.com:80  ', 'example.com'],
  ])('reads %j as %j', (header, expected) => {
    expect(hostnameOf(header)).toBe(expected);
  });

  it.each([undefined, null, '', '   ', '[::1', 42, ':3001'])('gives null for %j', (header) => {
    expect(hostnameOf(header)).toBeNull();
  });
});

describe('hostGuard', () => {
  const guard = hostGuard(['localhost', '127.0.0.1', '[::1]']);
  const run = (host) => {
    const next = vi.fn();
    guard({ headers: host === undefined ? {} : { host } }, {}, next);
    return next.mock.calls[0][0];
  };

  it.each(['localhost:3001', '127.0.0.1:3001', '[::1]:3001', 'LocalHost:3001', 'localhost'])('lets %j through', (host) => {
    expect(run(host)).toBeUndefined();
  });

  it.each([
    'evil.example',
    'evil.example:3001',
    'localhost.evil.example',
    'evil.example.localhost.evil.example:3001',
    '127.0.0.1.evil.example',
    '192.168.1.20:3001',
    '0.0.0.0:3001',
    undefined,
    '',
  ])('refuses %j with a 403', (host) => {
    const error = run(host);
    expect(error.statusCode).toBe(403);
    expect(error.code).toBe('HOST_NOT_ALLOWED');
  });

  it('allows an extra name that was configured', () => {
    const custom = hostGuard(['localhost', 'my-laptop']);
    const next = vi.fn();
    custom({ headers: { host: 'my-laptop:3001' } }, {}, next);
    expect(next).toHaveBeenCalledWith();
  });
});

describe('the app', () => {
  const app = createApp();

  it('answers requests addressed to localhost', async () => {
    const res = await request(app).get('/definitely-not-a-route').set('Host', 'localhost:3001');
    expect(res.status).toBe(404); // reached the router
  });

  it('refuses a rebound domain before doing anything else, with a clean error', async () => {
    const res = await request(app).get('/items').set('Host', 'evil.example:3001');

    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      error: { code: 'HOST_NOT_ALLOWED', message: 'This address is not allowed to use the API' },
    });
  });

  it('refuses it for every method and path', async () => {
    for (const [method, path] of [['post', '/ingest'], ['post', '/query'], ['delete', '/items/x'], ['get', '/health'], ['get', '/stats']]) {
      const res = await request(app)[method](path).set('Host', 'evil.example').send({});
      expect(res.status, `${method} ${path}`).toBe(403);
    }
  });
});
