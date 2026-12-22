import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';

function send(res, status, code, message, details) {
  res.status(status).json({
    error: { code, message, ...(details ? { details } : {}) },
  });
}

export function notFound(req, res) {
  send(res, 404, 'NOT_FOUND', `Route ${req.method} ${req.path} not found`);
}

// Must keep four parameters so Express recognises it as an error handler.
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  const log = req.log ?? logger;

  // Errors raised by the JSON body parser.
  if (err.type === 'entity.too.large') {
    return send(res, 413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
  }
  if (err.type === 'entity.parse.failed') {
    return send(res, 400, 'INVALID_JSON', 'Request body is not valid JSON');
  }

  // Errors we raised on purpose, with messages that are safe to expose.
  if (err instanceof AppError) {
    if (err.statusCode >= 500) log.error({ err }, 'Application error');
    return send(res, err.statusCode, err.code, err.message, err.details);
  }

  // Anything else is a bug: log the details, return a generic message (no stack trace).
  log.error({ err }, 'Unhandled error');
  return send(res, 500, 'INTERNAL_ERROR', 'Internal server error');
}
