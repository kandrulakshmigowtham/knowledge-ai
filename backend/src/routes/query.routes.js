import { Router } from 'express';
import { query } from '../controllers/query.controller.js';
import { concurrencyLimit } from '../middleware/concurrencyLimit.js';
import { env } from '../config/env.js';
import { validate } from '../middleware/validate.js';
import { querySchema } from '../validators/query.validator.js';

const router = Router();

// A question keeps the local model busy for many seconds, so only a few run at once.
const limitQuestions = concurrencyLimit(env.QUERY_MAX_CONCURRENT, {
  code: 'ASSISTANT_BUSY',
  message: 'The assistant is still answering another question. Wait for it to finish and try again.',
});

router.post('/', validate(querySchema), limitQuestions, query);

export default router;
