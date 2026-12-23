import { Router } from 'express';
import { deleteItem, getItem, listItems, retryItem } from '../controllers/items.controller.js';
import { validate } from '../middleware/validate.js';
import { itemIdParamsSchema, listItemsQuerySchema } from '../validators/items.validator.js';

const router = Router();

router.get('/', validate(listItemsQuerySchema, 'query'), listItems);
router.get('/:id', validate(itemIdParamsSchema, 'params'), getItem);
router.delete('/:id', validate(itemIdParamsSchema, 'params'), deleteItem);
router.post('/:id/retry', validate(itemIdParamsSchema, 'params'), retryItem);

export default router;
