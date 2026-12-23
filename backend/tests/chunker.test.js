import { describe, it, expect } from 'vitest';
import { chunkText } from '../src/utils/chunker.js';

const words = (text) => text.split(/\s+/).filter(Boolean);
const texts = (chunks) => chunks.map((c) => c.text);

// Sentences of varying length, numbered so order and coverage can be checked.
function makeProse(sentenceCount) {
  return Array.from(
    { length: sentenceCount },
    (_, i) => `Sentence number ${i} talks about topic ${i % 7} in some detail.`
  ).join(' ');
}

describe('chunkText: basic behaviour', () => {
  it.each([
    ['empty string', ''],
    ['only spaces', '    '],
    ['only newlines', '\n\n\n'],
    ['null', null],
    ['undefined', undefined],
    ['a number', 42],
  ])('returns no chunks for %s', (_name, input) => {
    expect(chunkText(input)).toEqual([]);
  });

  it('keeps short text as a single chunk', () => {
    expect(chunkText('Just a short note.')).toEqual([{ index: 0, text: 'Just a short note.' }]);
  });

  it('trims whitespace around chunks', () => {
    const [chunk] = chunkText('\n\n  Hello world.  \n\n');
    expect(chunk.text).toBe('Hello world.');
  });

  it('numbers chunks from 0 in reading order', () => {
    const chunks = chunkText(makeProse(60), { chunkSize: 200, overlap: 30 });
    expect(chunks.length).toBeGreaterThan(5);
    expect(chunks.map((c) => c.index)).toEqual(chunks.map((_, i) => i));
  });

  it('gives the same result every time for the same input', () => {
    const text = makeProse(80);
    const options = { chunkSize: 300, overlap: 50 };
    expect(chunkText(text, options)).toEqual(chunkText(text, options));
  });
});

describe('chunkText: size limit', () => {
  it.each([
    ['prose', makeProse(200)],
    ['paragraphs', Array.from({ length: 30 }, (_, i) => `Paragraph ${i}. `.repeat(20)).join('\n\n')],
    ['one long line without sentence ends', 'word '.repeat(500)],
    ['one unbroken string', 'x'.repeat(5000)],
    ['lines only', Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n')],
  ])('never makes a chunk longer than chunkSize (%s)', (_name, text) => {
    const chunkSize = 250;
    const chunks = chunkText(text, { chunkSize, overlap: 40 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.text.length).toBeLessThanOrEqual(chunkSize);
      expect(chunk.text.length).toBeGreaterThan(0);
    }
  });

  it('works with the real default sizes on a long document', () => {
    const chunks = chunkText(makeProse(1500));
    expect(chunks.length).toBeGreaterThan(10);
    for (const chunk of chunks) expect(chunk.text.length).toBeLessThanOrEqual(1000);
  });
});

describe('chunkText: nothing is lost', () => {
  it('keeps every word, in order', () => {
    const text = makeProse(120);
    const chunks = chunkText(text, { chunkSize: 300, overlap: 60 });

    // Walk through the original words. Each chunk must continue where the last one ended,
    // apart from the words it repeats from the previous chunk (the overlap).
    const original = words(text);
    let position = 0;
    chunks.forEach((chunk, i) => {
      const chunkWords = words(chunk.text);
      const repeated = i === 0 ? 0 : findOverlapWords(original, chunkWords, position);
      const fresh = chunkWords.slice(repeated);
      expect(fresh.length).toBeGreaterThan(0);
      expect(fresh).toEqual(original.slice(position, position + fresh.length));
      position += fresh.length;
    });
    expect(position).toBe(original.length);
  });

  it('keeps a text that fits in one chunk exactly as it is', () => {
    const text = 'First paragraph.\n\nSecond paragraph.\nA line.';
    expect(texts(chunkText(text, { chunkSize: 500 }))).toEqual([text]);
  });

  it('does not lose text that has no usable separators', () => {
    const text = 'abcdefghij'.repeat(120);
    const chunks = chunkText(text, { chunkSize: 100, overlap: 0 });
    expect(chunks.map((c) => c.text).join('')).toBe(text);
  });
});

// Number of words at the start of a chunk that repeat the end of the text read so far.
function findOverlapWords(original, chunkWords, position) {
  for (let n = Math.min(chunkWords.length, position); n > 0; n -= 1) {
    const head = chunkWords.slice(0, n).join(' ');
    const before = original.slice(position - n, position).join(' ');
    if (head === before) return n;
  }
  return 0;
}

describe('chunkText: overlap', () => {
  it('repeats the end of one chunk at the start of the next', () => {
    const chunks = chunkText(makeProse(60), { chunkSize: 300, overlap: 80 });
    for (let i = 1; i < chunks.length; i += 1) {
      const previousWords = words(chunks[i - 1].text);
      const firstWord = words(chunks[i].text)[0];
      expect(previousWords).toContain(firstWord);
    }
  });

  it('starts the overlap at a sentence when it can', () => {
    const chunks = chunkText(makeProse(60), { chunkSize: 300, overlap: 100 });
    const withOverlap = chunks.slice(1);
    const startsAtSentence = withOverlap.filter((c) => /^Sentence number \d+/.test(c.text));
    expect(startsAtSentence.length).toBe(withOverlap.length);
  });

  it('never starts a chunk in the middle of a word', () => {
    const text = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu '.repeat(40);
    const vocabulary = new Set(words(text));
    const chunks = chunkText(text, { chunkSize: 120, overlap: 30 });
    for (const chunk of chunks) {
      for (const word of words(chunk.text)) expect(vocabulary.has(word)).toBe(true);
    }
  });

  it('adds no overlap when overlap is 0', () => {
    const text = makeProse(60);
    const chunks = chunkText(text, { chunkSize: 300, overlap: 0 });
    const total = chunks.reduce((sum, c) => sum + words(c.text).length, 0);
    expect(total).toBe(words(text).length);
  });

  it('adds overlap only where it fits within the size limit', () => {
    // Each paragraph almost fills a chunk, so there is no room to repeat anything.
    const paragraphs = Array.from({ length: 5 }, (_, i) => `P${i} ` + 'y'.repeat(90)).join('\n\n');
    const chunks = chunkText(paragraphs, { chunkSize: 100, overlap: 40 });
    for (const chunk of chunks) expect(chunk.text.length).toBeLessThanOrEqual(100);
  });
});

describe('chunkText: natural boundaries', () => {
  it('splits between paragraphs when they fit', () => {
    const a = 'Alpha. '.repeat(20).trim();
    const b = 'Beta. '.repeat(20).trim();
    const chunks = chunkText(`${a}\n\n${b}`, { chunkSize: 200, overlap: 0 });
    expect(texts(chunks)).toEqual([a, b]);
  });

  it('splits an oversize paragraph at sentence ends', () => {
    const paragraph = makeProse(30);
    const chunks = chunkText(paragraph, { chunkSize: 200, overlap: 0 });
    for (const chunk of chunks) expect(chunk.text.endsWith('.')).toBe(true);
  });

  it('keeps a heading with the paragraph that follows when they fit together', () => {
    const text = '# Setup\nInstall the tools first.\n\n# Usage\nRun the app.';
    expect(texts(chunkText(text, { chunkSize: 500 }))).toEqual([text]);
  });

  it('handles Windows line endings in the input', () => {
    const text = `${'First. '.repeat(30)}\r\n\r\n${'Second. '.repeat(30)}`;
    const chunks = chunkText(text, { chunkSize: 250, overlap: 0 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) expect(chunk.text.length).toBeLessThanOrEqual(250);
  });
});

describe('chunkText: unusual characters', () => {
  it('does not cut an emoji in half', () => {
    const text = '😀'.repeat(300); // each emoji is two UTF-16 units
    const chunks = chunkText(text, { chunkSize: 101, overlap: 0 });
    for (const chunk of chunks) {
      expect(chunk.text).toBe(Array.from(chunk.text).join(''));
      expect(chunk.text).not.toMatch(/^[\udc00-\udfff]/);
      expect(chunk.text).not.toMatch(/[\ud800-\udbff]$/);
    }
    expect(chunks.map((c) => c.text).join('')).toBe(text);
  });

  it('handles non-Latin text', () => {
    const text = 'यह एक परीक्षण वाक्य है। '.repeat(80);
    const chunks = chunkText(text, { chunkSize: 200, overlap: 30 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) expect(chunk.text.length).toBeLessThanOrEqual(200);
  });
});

describe('chunkText: options', () => {
  it.each([
    [{ chunkSize: 0 }],
    [{ chunkSize: 5 }],
    [{ chunkSize: 100.5 }],
    [{ chunkSize: '100' }],
    [{ chunkSize: 100, overlap: -1 }],
    [{ chunkSize: 100, overlap: 50 }],
    [{ chunkSize: 100, overlap: 80 }],
    [{ chunkSize: 100, overlap: 10.5 }],
  ])('rejects invalid options %j', (options) => {
    expect(() => chunkText('some text', options)).toThrow(RangeError);
  });

  it('accepts the largest allowed overlap', () => {
    expect(() => chunkText(makeProse(40), { chunkSize: 100, overlap: 49 })).not.toThrow();
  });

  it('terminates on a large input', () => {
    const text = makeProse(20000); // about 1 MB
    const chunks = chunkText(text);
    expect(chunks.length).toBeGreaterThan(500);
  });
});
