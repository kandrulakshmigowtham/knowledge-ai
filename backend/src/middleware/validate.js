import { AppError } from '../utils/AppError.js';

// Validates req[source] ('body' | 'query' | 'params') against a Zod schema.
// The parsed result is stored on req.validated[source]; controllers should read from there.
export function validate(schema, source = 'body') {
  return (req, res, next) => {
    const result = schema.safeParse(req[source]);

    if (!result.success) {
      const details = result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      }));
      return next(new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', details));
    }

    req.validated = { ...(req.validated ?? {}), [source]: result.data };
    return next();
  };
}
