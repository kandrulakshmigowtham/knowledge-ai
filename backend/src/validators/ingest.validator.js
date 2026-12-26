import { z } from 'zod';
import { limits } from '../config/limits.js';
import { normalizeText } from '../utils/text.js';

const titleSchema = z
  .string({ error: 'title must be a string' })
  .transform((value) => value.replace(/\s+/g, ' ').trim())
  .pipe(z.string().max(limits.titleMaxChars, `title must be at most ${limits.titleMaxChars} characters`))
  .optional();

const noteSchema = z.object({
  type: z.literal('note'),
  title: titleSchema,
  content: z
    .string({ error: 'content is required and must be a string' })
    .transform(normalizeText)
    .pipe(
      z
        .string()
        .min(1, 'content must not be empty')
        .max(limits.noteMaxChars, `content must be at most ${limits.noteMaxChars} characters`)
    ),
});

// A web page to fetch and save. The address itself is checked again by the SSRF protection.
const urlSchema = z.object({
  type: z.literal('url'),
  title: titleSchema,
  url: z
    .string({ error: 'url is required and must be a string' })
    .trim()
    .min(1, 'url must not be empty')
    .max(limits.urlMaxChars, `url must be at most ${limits.urlMaxChars} characters`),
});

export const ingestSchema = z.discriminatedUnion('type', [noteSchema, urlSchema]);
