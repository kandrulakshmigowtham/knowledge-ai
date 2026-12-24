import { Router } from 'express';
import { query } from '../controllers/query.controller.js';
import { validate } from '../middleware/validate.js';
import { querySchema } from '../validators/query.validator.js';

const router = Router();

router.post('/', validate(querySchema), query);

export default router;
