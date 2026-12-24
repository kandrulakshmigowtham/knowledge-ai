import { describe, it, expect } from 'vitest';
import { toVectorLiteral } from '../src/utils/vector.js';

describe('toVectorLiteral', () => {
  it('formats numbers the way pgvector reads them', () => {
    expect(toVectorLiteral([0.1, -0.25, 3])).toBe('[0.1,-0.25,3]');
  });

  it('keeps very small and very large numbers readable by pgvector', () => {
    expect(toVectorLiteral([1e-7, 2.5e10])).toBe('[1e-7,25000000000]');
  });

  it.each([
    ['an empty array', []],
    ['not an array', 'abc'],
    ['null', null],
    ['NaN', [1, NaN]],
    ['Infinity', [1, Infinity]],
    ['a string element', [1, '2']],
    ['a null element', [1, null]],
  ])('rejects %s', (_name, input) => {
    expect(() => toVectorLiteral(input)).toThrow(TypeError);
  });
});
