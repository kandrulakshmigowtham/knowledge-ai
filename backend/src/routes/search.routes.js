import { Router } from 'express';
import { search } from '../controllers/search.controller.js';
import { validate } from '../middleware/validate.js';
import { searchSchema } from '../validators/search.validator.js';

const router = Router();

router.post('/', validate(searchSchema), search);

export default router;
