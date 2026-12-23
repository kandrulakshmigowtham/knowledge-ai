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

export async function deleteItem(req, res) {
  const deleted = await itemsRepository.deleteItem(req.validated.params.id);
  if (!deleted) throw new AppError(404, 'NOT_FOUND', 'Item not found');

  res.status(204).end();
}

export async function retryItem(req, res) {
  const { id } = req.validated.params;
  const outcome = await itemsRepository.retryItem(id);

  if (outcome === 'not_found') throw new AppError(404, 'NOT_FOUND', 'Item not found');
  if (outcome === 'not_failed') {
    throw new AppError(409, 'NOT_FAILED', 'Only items that failed processing can be retried');
  }

  res.status(202).json({ data: { id, status: 'pending' } });
}
