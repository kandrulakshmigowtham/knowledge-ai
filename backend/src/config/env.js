import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  // Which network address the API listens on. 127.0.0.1 means only this computer can reach it.
  HOST: z.string().min(1).default('127.0.0.1'),
  // Host names the API answers to. Anything else (for example a rebound domain) gets 403.
  ALLOWED_HOSTS: z
    .string()
    .default('localhost,127.0.0.1,[::1]')
    .transform((value) => value.split(',').map((host) => host.trim()).filter(Boolean)),
  PORT: z.coerce.number().int().positive().default(3001),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  JSON_BODY_LIMIT: z.string().min(1).default('1mb'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

  // Background worker
  WORKER_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  WORKER_POLL_INTERVAL_MS: z.coerce.number().int().min(100).default(1000),
  JOB_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  JOB_RETRY_BASE_SECONDS: z.coerce.number().int().min(1).default(5),
  JOB_LOCK_TIMEOUT_SECONDS: z.coerce.number().int().min(30).default(600),

  // Local AI (Ollama). The first request after startup is slow because the model has to be
  // loaded into memory, hence the generous timeouts on a CPU-only machine.
  OLLAMA_BASE_URL: z.string().url().default('http://localhost:11434'),
  OLLAMA_EMBEDDING_MODEL: z.string().min(1).default('nomic-embed-text'),
  OLLAMA_CHAT_MODEL: z.string().min(1).default('llama3.2:3b'),
  EMBEDDING_DIMENSIONS: z.coerce.number().int().positive().default(768),
  OLLAMA_EMBED_TIMEOUT_MS: z.coerce.number().int().min(1000).default(60000),
  OLLAMA_CHAT_TIMEOUT_MS: z.coerce.number().int().min(1000).default(180000),

  // Questions the assistant answers at the same time; the next one gets 429 ASSISTANT_BUSY.
  QUERY_MAX_CONCURRENT: z.coerce.number().int().min(1).max(20).default(2),

  // Search: a chunk counts as relevant when its cosine similarity to the question is at least
  // this (0 = unrelated, 1 = identical meaning). Measured with nomic-embed-text: unrelated
  // questions scored up to 0.53, the weakest relevant best match was 0.74, so 0.6 sits between.
  SEARCH_MIN_SCORE: z.coerce.number().min(0).max(1).default(0.6),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const problems = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
    .join('\n');
  throw new Error(
    `Invalid environment configuration:\n${problems}\nCheck backend/.env against backend/.env.example.`
  );
}

export const env = parsed.data;
