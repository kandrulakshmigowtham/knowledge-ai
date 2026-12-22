import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

vi.mock('../src/repositories/health.repository.js', () => ({ ping: vi.fn() }));

import { ping } from '../src/repositories/health.repository.js';
import { createApp } from '../src/app.js';

const app = createApp();

describe('GET /health', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('returns 200 when the database is reachable', async () => {
    ping.mockResolvedValue(true);

    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('ok');
    expect(res.body.data.database).toBe('up');
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('returns 503 without leaking internals when the database is down', async () => {
    ping.mockRejectedValue(new Error('connection refused to 10.0.0.5'));

    const res = await request(app).get('/health');

    expect(res.status).toBe(503);
    expect(res.body.data.status).toBe('degraded');
    expect(res.body.data.database).toBe('down');
    expect(JSON.stringify(res.body)).not.toContain('10.0.0.5');
  });
});

describe('error handling', () => {
  it('returns a JSON 404 for unknown routes', async () => {
    const res = await request(app).get('/nope');

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('returns 400 INVALID_JSON for malformed JSON bodies', async () => {
    const res = await request(app)
      .post('/anything')
      .set('Content-Type', 'application/json')
      .send('{"broken":');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('returns 413 PAYLOAD_TOO_LARGE when the body exceeds the limit', async () => {
    const res = await request(app)
      .post('/anything')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ text: 'a'.repeat(1.5 * 1024 * 1024) }));

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});
