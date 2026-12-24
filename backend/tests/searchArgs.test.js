import { describe, it, expect } from 'vitest';
import { parseSearchArgs } from '../scripts/searchArgs.js';

describe('parseSearchArgs', () => {
  it('reads a question given as one argument, with the default limit', () => {
    expect(parseSearchArgs(['What is RAG?'])).toEqual({ query: 'What is RAG?', limit: 8 });
  });

  it('joins a question that arrives as separate words', () => {
    expect(parseSearchArgs(['What', 'is', 'RAG?'])).toEqual({ query: 'What is RAG?', limit: 8 });
  });

  it('reads --limit after the question', () => {
    expect(parseSearchArgs(['What is RAG?', '--limit', '3'])).toEqual({ query: 'What is RAG?', limit: 3 });
  });

  it('reads --limit before the question', () => {
    expect(parseSearchArgs(['--limit', '3', 'What', 'is', 'RAG?'])).toEqual({ query: 'What is RAG?', limit: 3 });
  });

  it('reads --limit=N', () => {
    expect(parseSearchArgs(['what', '--limit=12'])).toEqual({ query: 'what', limit: 12 });
  });

  it.each([
    ['no question', []],
    ['only a limit', ['--limit', '5']],
    ['a blank question', ['   ']],
    ['a limit of 0', ['q', '--limit', '0']],
    ['a limit above 20', ['q', '--limit', '21']],
    ['a limit that is not a number', ['q', '--limit', 'many']],
    ['a fractional limit', ['q', '--limit', '2.5']],
    ['a --limit with no value', ['q', '--limit']],
  ])('rejects %s with the usage message', (_name, args) => {
    expect(() => parseSearchArgs(args)).toThrow(/Usage: npm run search/);
  });
});
