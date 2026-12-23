import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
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
