import { z } from 'zod';
import { limits } from '../config/limits.js';

export const searchSchema = z.object({
  query: z
    .string({ error: 'query is required' })
    .trim()
    .min(1, 'query must not be empty')
    .max(limits.searchQueryMaxChars, `query must be at most ${limits.searchQueryMaxChars} characters`),
  limit: z.number().int().min(1).max(limits.searchMaxLimit).default(limits.searchDefaultLimit),
});
