import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { concurrencyLimit } from '../src/middleware/concurrencyLimit.js';

const options = { code: 'BUSY', message: 'Busy' };

function enter(middleware) {
  const res = new EventEmitter();
  const next = vi.fn();
  middleware({}, res, next);
  return { res, next };
}

describe('concurrencyLimit', () => {
  it('lets requests through up to the limit', () => {
    const middleware = concurrencyLimit(2, options);

    const a = enter(middleware);
    const b = enter(middleware);

    expect(a.next).toHaveBeenCalledWith();
    expect(b.next).toHaveBeenCalledWith();
  });

  it('refuses the next request with a 429 and the given code', () => {
    const middleware = concurrencyLimit(1, options);
    enter(middleware);

    const refused = enter(middleware);

    const error = refused.next.mock.calls[0][0];
    expect(error.statusCode).toBe(429);
    expect(error.code).toBe('BUSY');
    expect(error.message).toBe('Busy');
  });

  it('frees a place when a response closes', () => {
    const middleware = concurrencyLimit(1, options);
    const first = enter(middleware);

    first.res.emit('close');

    expect(enter(middleware).next).toHaveBeenCalledWith();
  });

  it('frees a place only once, however often close is emitted', () => {
    const middleware = concurrencyLimit(2, options);
    const first = enter(middleware);
    enter(middleware);

    first.res.emit('close');
    first.res.emit('close');
    first.res.emit('close');

    expect(enter(middleware).next).toHaveBeenCalledWith(); // the place that was freed
    expect(enter(middleware).next.mock.calls[0][0]?.statusCode).toBe(429); // and no extra ones
  });

  it('keeps separate counts for separate limiters', () => {
    const one = concurrencyLimit(1, options);
    const two = concurrencyLimit(1, options);
    enter(one);

    expect(enter(two).next).toHaveBeenCalledWith();
  });
});
