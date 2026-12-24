import { Router } from 'express';
import healthRoutes from './health.routes.js';
import ingestRoutes from './ingest.routes.js';
import itemsRoutes from './items.routes.js';
import searchRoutes from './search.routes.js';

const router = Router();

router.use('/health', healthRoutes);
router.use('/ingest', ingestRoutes);
router.use('/items', itemsRoutes);
router.use('/search', searchRoutes);

export default router;
