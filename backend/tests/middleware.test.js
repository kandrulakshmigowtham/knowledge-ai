import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { z } from 'zod';
import { validate } from '../src/middleware/validate.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { AppError } from '../src/utils/AppError.js';

function buildApp() {
  const app = express();
  app.use(express.json());

  const schema = z.object({ name: z.string().trim().min(1, 'name is required') });
  app.post('/validated', validate(schema), (req, res) => {
    res.json({ data: req.validated.body });
  });

  app.get('/boom', () => {
    throw new Error('secret database password is hunter2');
  });
  app.get('/known', () => {
    throw new AppError(409, 'CONFLICT', 'Already exists');
  });

  app.use(errorHandler);
  return app;
}

describe('validate middleware', () => {
  it('passes valid input through with parsed data', async () => {
    const res = await request(buildApp()).post('/validated').send({ name: '  Ada  ' });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ name: 'Ada' });
  });

  it('returns 400 VALIDATION_ERROR with field details for invalid input', async () => {
    const res = await request(buildApp()).post('/validated').send({ name: '' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details[0].path).toBe('name');
  });
});

describe('errorHandler', () => {
  it('hides details of unexpected errors', async () => {
    const res = await request(buildApp()).get('/boom');

    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(res.body)).not.toContain('hunter2');
    expect(JSON.stringify(res.body)).not.toContain('stack');
  });

  it('returns the status and code of AppError', async () => {
    const res = await request(buildApp()).get('/known');

    expect(res.status).toBe(409);
    expect(res.body.error).toEqual({ code: 'CONFLICT', message: 'Already exists' });
  });
});
