import * as itemsRepository from '../repositories/knowledgeItems.repository.js';
import { AppError } from '../utils/AppError.js';

export async function listItems(req, res) {
  const { limit, offset, status, sourceType, q } = req.validated.query;
  const { items, total } = await itemsRepository.listItems({ limit, offset, status, sourceType, q });

  res.json({ data: items, meta: { total, limit, offset } });
}

export async function getItem(req, res) {
  const item = await itemsRepository.getItemById(req.validated.params.id);
  if (!item) throw new AppError(404, 'NOT_FOUND', 'Item not found');

  res.json({ data: item });
}
