import { answerQuestion, queryModel, queryMinScore } from '../services/query.service.js';

export async function query(req, res) {
  const { question, limit } = req.validated.body;
  const result = await answerQuestion(question, { limit });

  res.json({
    data: result,
    meta: { question, model: queryModel(), minScore: queryMinScore() },
  });
}
