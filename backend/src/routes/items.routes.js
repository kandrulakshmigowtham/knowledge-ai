import { Router } from 'express';
import { getItem, listItems } from '../controllers/items.controller.js';
import { validate } from '../middleware/validate.js';
import { itemIdParamsSchema, listItemsQuerySchema } from '../validators/items.validator.js';

const router = Router();

router.get('/', validate(listItemsQuerySchema, 'query'), listItems);
router.get('/:id', validate(itemIdParamsSchema, 'params'), getItem);

export default router;
