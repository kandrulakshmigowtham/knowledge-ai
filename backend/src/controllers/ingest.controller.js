import * as ingestionService from '../services/ingestion.service.js';

// 202 Accepted: the item is saved and queued; chunking and embedding finish in the background.
// The client follows progress through the item's `status`.
export async function ingest(req, res) {
  const item = await ingestionService.ingest(req.validated.body);

  res.status(202).json({
    data: {
      id: item.id,
      title: item.title,
      sourceType: item.sourceType,
      status: item.status,
    },
  });
}
