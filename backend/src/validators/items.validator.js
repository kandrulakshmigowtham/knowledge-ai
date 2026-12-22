import { z } from 'zod';

export const listItemsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  status: z.enum(['pending', 'processing', 'completed', 'failed']).optional(),
  sourceType: z.enum(['note', 'url']).optional(),
  q: z
    .string()
    .trim()
    .max(200)
    .optional()
    .transform((value) => value || undefined),
});

export const itemIdParamsSchema = z.object({
  id: z.uuid('id must be a valid UUID'),
});
