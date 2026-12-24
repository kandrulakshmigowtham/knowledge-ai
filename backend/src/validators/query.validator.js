import { z } from 'zod';
import { limits } from '../config/limits.js';

export const querySchema = z.object({
  question: z
    .string({ error: 'question is required' })
    .trim()
    .min(1, 'question must not be empty')
    .max(limits.searchQueryMaxChars, `question must be at most ${limits.searchQueryMaxChars} characters`),
  limit: z.number().int().min(1).max(limits.queryMaxContextChunks).default(limits.queryContextChunks),
});
