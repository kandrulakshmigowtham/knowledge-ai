import { answerQuestion, queryModel, queryMinScore } from '../services/query.service.js';

export async function query(req, res) {
  const { question, limit } = req.validated.body;

  // When the browser gives up (Cancel, closed tab) before the answer is sent, stop the model.
  // On a CPU a single answer can keep the machine busy for a minute.
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  let result;
  try {
    result = await answerQuestion(question, { limit, signal: controller.signal });
  } catch (err) {
    if (controller.signal.aborted) {
      req.log.info('The client left before the answer was ready; the model call was cancelled');
      return;
    }
    throw err;
  }

  res.json({
    data: result,
    meta: { question, model: queryModel(), minScore: queryMinScore() },
  });
}
