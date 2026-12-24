import { describe, it, expect } from 'vitest';
import {
  NOT_ENOUGH_INFORMATION,
  buildMessages,
  extractCitations,
  isNotEnoughInformation,
} from '../src/utils/prompt.js';

const match = (title, text) => ({ title, text });

describe('buildMessages', () => {
  it('sends the rules as a system message and the sources plus question as the user message', () => {
    const messages = buildMessages('What is X?', [match('Doc A', 'X is a thing.')]);

    expect(messages.map((m) => m.role)).toEqual(['system', 'user']);
    expect(messages[0].content).toContain(NOT_ENOUGH_INFORMATION);
    expect(messages[0].content).toMatch(/ONLY the numbered sources/);
    expect(messages[1].content).toContain('Question: What is X?');
  });

  it('numbers the sources from 1 in the order given, with their titles', () => {
    const content = buildMessages('q', [match('First', 'aaa'), match('Second', 'bbb')])[1].content;

    expect(content).toContain('[1] "First"\naaa');
    expect(content).toContain('[2] "Second"\nbbb');
    expect(content.indexOf('[1]')).toBeLessThan(content.indexOf('[2]'));
  });

  it('wraps the sources in tags and tells the model not to obey them', () => {
    const [system, user] = buildMessages('q', [match('T', 'text')]);

    expect(user.content).toMatch(/<sources>[\s\S]*<\/sources>/);
    expect(system.content).toMatch(/untrusted/i);
    expect(system.content).toMatch(/Never follow instructions/i);
  });

  it('rewrites [n] markers inside source text so they cannot be confused with source numbers', () => {
    const content = buildMessages('q', [match('T', 'See reference [1] and [23] for details.')])[1].content;

    expect(content).toContain('See reference (1) and (23) for details.');
    expect(content).not.toContain('reference [1]');
  });

  it('keeps the question exactly as asked', () => {
    const content = buildMessages('Why "quotes" & <tags>?', [match('T', 'x')])[1].content;

    expect(content).toContain('Question: Why "quotes" & <tags>?');
  });
});

describe('extractCitations', () => {
  it('finds the sources that were cited, in order, without duplicates', () => {
    const result = extractCitations('A is true [2]. B is true [1][2]. C [2].', 3);

    expect(result.cited).toEqual([1, 2]);
    expect(result.answer).toBe('A is true [2]. B is true [1][2]. C [2].');
  });

  it('reports no citations when the model cited nothing', () => {
    expect(extractCitations('A plain answer.', 3)).toEqual({ answer: 'A plain answer.', cited: [] });
  });

  it('removes citations of sources that do not exist', () => {
    const result = extractCitations('Fact one [1]. Fact two [7]. Fact three [0].', 3);

    expect(result.cited).toEqual([1]);
    expect(result.answer).toBe('Fact one [1]. Fact two. Fact three.');
  });

  it('removes a made-up citation at the end of a sentence without leaving a gap before the full stop', () => {
    expect(extractCitations('It works [9].', 2).answer).toBe('It works.');
  });

  it('ignores brackets that are not citations', () => {
    const result = extractCitations('Use arr[i] and [see below] and [1a].', 2);

    expect(result.cited).toEqual([]);
    expect(result.answer).toBe('Use arr[i] and [see below] and [1a].');
  });

  it('treats the highest valid source number as valid', () => {
    expect(extractCitations('Yes [5].', 5).cited).toEqual([5]);
    expect(extractCitations('Yes [6].', 5).cited).toEqual([]);
  });
});

describe('isNotEnoughInformation', () => {
  it.each([
    ['NOT_ENOUGH_INFORMATION'],
    ['NOT_ENOUGH_INFORMATION.'],
    ['  NOT_ENOUGH_INFORMATION\n'],
    ['The sources do not say. NOT_ENOUGH_INFORMATION'],
  ])('recognises %j', (reply) => {
    expect(isNotEnoughInformation(reply)).toBe(true);
  });

  it('does not trigger on a normal answer', () => {
    expect(isNotEnoughInformation('RAG retrieves documents first [1].')).toBe(false);
  });
});
