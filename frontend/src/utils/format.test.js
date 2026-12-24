import { describe, it, expect } from 'vitest';
import { formatDateTime, formatNumber, isHttpUrl, plural } from './format.js';

describe('isHttpUrl', () => {
  it.each(['http://example.com', 'https://example.com/a?b=1#c'])('accepts %s', (value) => {
    expect(isHttpUrl(value)).toBe(true);
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,<script>1</script>',
    'ftp://example.com',
    'file:///etc/passwd',
    'example.com',
    '',
    null,
    undefined,
    42,
  ])('rejects %j', (value) => {
    expect(isHttpUrl(value)).toBe(false);
  });
});

describe('plural', () => {
  it('uses the singular for exactly one', () => {
    expect(plural(1, 'word')).toBe('1 word');
    expect(plural(0, 'word')).toBe('0 words');
    expect(plural(2, 'word')).toBe('2 words');
  });

  it('accepts an irregular plural', () => {
    expect(plural(2, 'entry', 'entries')).toBe('2 entries');
  });
});

describe('formatDateTime', () => {
  it('formats a valid date', () => {
    expect(formatDateTime('2026-12-20T10:30:00.000Z')).toMatch(/2026/);
  });

  it.each([null, undefined, '', 'not a date'])('returns an empty string for %j', (value) => {
    expect(formatDateTime(value)).toBe('');
  });
});

describe('formatNumber', () => {
  it('formats numbers and treats a missing value as 0', () => {
    expect(formatNumber(1234)).toMatch(/1.?234/);
    expect(formatNumber(undefined)).toBe('0');
  });
});
