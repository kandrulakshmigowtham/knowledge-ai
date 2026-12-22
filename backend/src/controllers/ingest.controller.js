import * as ingestionService from '../services/ingestion.service.js';

export async function ingest(req, res) {
  const item = await ingestionService.ingest(req.validated.body);

  res.status(201).json({
    data: {
      id: item.id,
      title: item.title,
      sourceType: item.sourceType,
      status: item.status,
    },
  });
}
