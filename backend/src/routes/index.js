import { Router } from 'express';
import healthRoutes from './health.routes.js';
import ingestRoutes from './ingest.routes.js';
import itemsRoutes from './items.routes.js';
import searchRoutes from './search.routes.js';
import queryRoutes from './query.routes.js';
import statsRoutes from './stats.routes.js';

const router = Router();

router.use('/health', healthRoutes);
router.use('/ingest', ingestRoutes);
router.use('/items', itemsRoutes);
router.use('/search', searchRoutes);
router.use('/query', queryRoutes);
router.use('/stats', statsRoutes);

export default router;
