import pino from 'pino';
import { env } from '../config/env.js';

// Structured JSON logs. In development, `npm run dev` pipes them through pino-pretty.
export const logger = pino({
  level: env.LOG_LEVEL,
  redact: ['req.headers.authorization', 'req.headers.cookie'],
});
