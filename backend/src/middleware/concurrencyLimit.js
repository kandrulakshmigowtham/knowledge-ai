import { AppError } from '../utils/AppError.js';

// Lets at most `max` requests through this middleware at the same time; the next ones get
// 429 until one finishes. Used for the question endpoint, where each request occupies the
// local model for many seconds. The count is per process, which is enough for one backend.
export function concurrencyLimit(max, { code, message }) {
  let active = 0;

  return (req, res, next) => {
    if (active >= max) return next(new AppError(429, code, message));

    active += 1;
    let released = false;
    // "close" comes after a normal answer and also when the client disconnects.
    res.on('close', () => {
      if (released) return;
      released = true;
      active -= 1;
    });
    next();
  };
}
