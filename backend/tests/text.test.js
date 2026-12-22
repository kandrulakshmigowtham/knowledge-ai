import { describe, it, expect } from 'vitest';
import { countWords, deriveTitle, normalizeText } from '../src/utils/text.js';

describe('normalizeText', () => {
  it('converts Windows line endings and trims', () => {
    expect(normalizeText('  one\r\ntwo  \r\n')).toBe('one\ntwo');
  });

  it('collapses runs of blank lines to a single blank line', () => {
    expect(normalizeText('a\n\n\n\n\nb')).toBe('a\n\nb');
  });

  it('removes trailing spaces at the end of lines', () => {
    expect(normalizeText('a   \nb\t\nc')).toBe('a\nb\nc');
  });

  it('removes NUL characters that Postgres cannot store', () => {
    expect(normalizeText('he\u0000llo')).toBe('hello');
  });

  it('returns an empty string for whitespace-only input', () => {
    expect(normalizeText(' \n\t \n ')).toBe('');
  });
});

describe('deriveTitle', () => {
  it('uses the first non-empty line', () => {
    expect(deriveTitle('\n\n  First line  \nSecond line')).toBe('First line');
  });

  it('shortens long first lines with an ellipsis', () => {
    const title = deriveTitle('x'.repeat(200), 20);
    expect(title).toHaveLength(20);
    expect(title.endsWith('...')).toBe(true);
  });

  it('falls back when there is no text', () => {
    expect(deriveTitle('')).toBe('Untitled note');
  });
});

describe('countWords', () => {
  it('counts words separated by any whitespace', () => {
    expect(countWords('one  two\nthree\tfour')).toBe(4);
  });
});
