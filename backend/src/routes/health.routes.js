import { Router } from 'express';
import { getHealth, getAiHealth } from '../controllers/health.controller.js';

const router = Router();

router.get('/', getHealth);
router.get('/ai', getAiHealth);

export default router;
