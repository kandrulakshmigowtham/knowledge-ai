import { describe, it, expect } from 'vitest';
import { describeError } from './errors.js';
import { apiError, networkError } from '../test/fixtures.js';

describe('describeError', () => {
  it("uses the backend's own message, code and details", () => {
    const result = describeError(apiError(409, 'DUPLICATE_URL', 'This URL has already been saved', { existingItemId: 'abc' }));

    expect(result).toEqual({
      message: 'This URL has already been saved',
      code: 'DUPLICATE_URL',
      status: 409,
      details: { existingItemId: 'abc' },
    });
  });

  it('explains how to fix a backend that cannot be reached', () => {
    const result = describeError(networkError());

    expect(result.code).toBe('NETWORK');
    expect(result.message).toMatch(/Cannot reach the backend/);
  });

  it('recognises a timeout', () => {
    expect(describeError({ code: 'ECONNABORTED' }).code).toBe('TIMEOUT');
  });

  it('falls back to a generic message for anything else', () => {
    expect(describeError(new Error('boom')).message).toBe('Something went wrong. Please try again.');
    expect(describeError(undefined).message).toBe('Something went wrong. Please try again.');
  });

  it('does not show the internals of an unrecognised error', () => {
    expect(describeError(new Error('secret stack detail')).message).not.toMatch(/secret/);
  });
});
