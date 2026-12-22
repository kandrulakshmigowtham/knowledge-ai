import { Router } from 'express';
import { ingest } from '../controllers/ingest.controller.js';
import { validate } from '../middleware/validate.js';
import { ingestSchema } from '../validators/ingest.validator.js';

const router = Router();

router.post('/', validate(ingestSchema), ingest);

export default router;
