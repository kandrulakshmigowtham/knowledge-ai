import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

vi.mock('../src/services/aiHealth.service.js', async (importOriginal) => ({
  ...(await importOriginal()),
  aiHealthService: { check: vi.fn() },
}));

import { createAiHealthService, aiHealthService } from '../src/services/aiHealth.service.js';
import { createApp } from '../src/app.js';

const service = (listModels) =>
  createAiHealthService({
    client: { listModels },
    embeddingModel: 'nomic-embed-text',
    chatModel: 'llama3.2:3b',
  });

describe('AI health check', () => {
  it('is ready when both models are installed', async () => {
    const result = await service(async () => ['llama3.2:3b', 'nomic-embed-text:latest']).check();

    expect(result).toEqual({
      status: 'ready',
      models: {
        embedding: { name: 'nomic-embed-text', installed: true },
        chat: { name: 'llama3.2:3b', installed: true },
      },
    });
  });

  it.each([
    ['the chat model', ['nomic-embed-text:latest'], { embedding: true, chat: false }],
    ['the embedding model', ['llama3.2:3b'], { embedding: false, chat: true }],
    ['both models', [], { embedding: false, chat: false }],
  ])('reports missing models when %s is not installed', async (_name, installed, expected) => {
    const result = await service(async () => installed).check();

    expect(result.status).toBe('models_missing');
    expect(result.models.embedding.installed).toBe(expected.embedding);
    expect(result.models.chat.installed).toBe(expected.chat);
  });

  it('is unavailable, without throwing, when Ollama cannot be reached', async () => {
    const result = await service(async () => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:11434');
    }).check();

    expect(result.status).toBe('unavailable');
    expect(JSON.stringify(result)).not.toMatch(/ECONNREFUSED|127\.0\.0\.1/);
  });
});

describe('GET /health/ai', () => {
  const app = createApp();
  beforeEach(() => vi.resetAllMocks());

  it('answers 200 with the status, even when the AI is not ready', async () => {
    aiHealthService.check.mockResolvedValue({ status: 'unavailable', models: {} });

    const res = await request(app).get('/health/ai');

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('unavailable');
    expect(res.body.data.timestamp).toBeTruthy();
  });
});
