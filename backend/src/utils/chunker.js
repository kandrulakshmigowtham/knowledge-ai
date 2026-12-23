// Splits text into chunks for embedding and search.
//
// Why chunk at all: an embedding is one vector for a piece of text. A whole article in one
// vector blurs every topic together, so a question about one paragraph would match poorly.
// Small, focused chunks match precisely, and the few best ones fit the small local model's
// context window.
//
// Defaults (see config/limits.js): about 1000 characters (~250 tokens) per chunk with 150
// characters of overlap.
//   - Big enough to hold one complete idea (a few sentences or a short paragraph).
//   - Small enough that five retrieved chunks (~5000 characters) fit comfortably in a
//     3B model's prompt on a CPU-only machine.
//   - The overlap means a sentence that straddles a boundary still appears whole in one chunk.
//
// How it splits: it prefers natural boundaries, in this order: blank line (paragraph), line
// break, sentence end, word. Only text with no usable boundary (e.g. a very long unbroken
// string) is cut at a fixed length.

// Separators from the most to the least natural. Each one stays attached to the END of the
// piece before it, so joining the pieces back together reproduces the original text.
const SEPARATORS = [
  /\n{2,}/g, // paragraph break
  /\n/g, // line break
  /[.!?]["')\]]*\s+/g, // end of a sentence
  /\s+/g, // between words
];

function splitAfterSeparator(text, separator) {
  const pieces = [];
  let start = 0;
  for (const match of text.matchAll(separator)) {
    const end = match.index + match[0].length;
    if (end > start) {
      pieces.push(text.slice(start, end));
      start = end;
    }
  }
  if (start < text.length) pieces.push(text.slice(start));
  return pieces;
}

// Cuts text into fixed-size slices, never between the two halves of a surrogate pair
// (emoji and some rarer characters are stored as two UTF-16 units).
function hardCut(text, size) {
  const pieces = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + size, text.length);
    if (end < text.length) {
      const last = text.charCodeAt(end - 1);
      const isHighSurrogate = last >= 0xd800 && last <= 0xdbff;
      if (isHighSurrogate && end - start > 1) end -= 1;
    }
    pieces.push(text.slice(start, end));
    start = end;
  }
  return pieces;
}

// Breaks text into pieces that are each at most `size` characters, using the most natural
// boundary that works.
function splitIntoPieces(text, size, level = 0) {
  if (text.length <= size) return [text];
  if (level >= SEPARATORS.length) return hardCut(text, size);

  const parts = splitAfterSeparator(text, SEPARATORS[level]);
  if (parts.length === 1) return splitIntoPieces(text, size, level + 1);
  return parts.flatMap((part) => splitIntoPieces(part, size, level + 1));
}

// The end of the previous chunk, to repeat at the start of the next one. It begins at a
// sentence or word boundary so a chunk never starts in the middle of a word.
function overlapTail(chunk, overlap) {
  if (overlap <= 0) return '';
  const trimmed = chunk.trimEnd();
  if (trimmed.length <= overlap) return ''; // the whole chunk is shorter than the overlap

  let tail = trimmed.slice(trimmed.length - overlap);
  // Skip a leading low surrogate left over from slicing in the middle of a pair.
  const first = tail.charCodeAt(0);
  if (first >= 0xdc00 && first <= 0xdfff) tail = tail.slice(1);

  // Prefer to start at the beginning of a sentence, if that keeps a reasonable amount.
  const sentenceEnd = tail.match(/[.!?]["')\]]*\s+/);
  if (sentenceEnd) {
    const rest = tail.slice(sentenceEnd.index + sentenceEnd[0].length);
    if (rest.length >= overlap * 0.3) return rest + chunk.slice(trimmed.length);
  }

  // Otherwise start at the next word boundary.
  const wordBreak = tail.search(/\s/);
  if (wordBreak === -1) return ''; // one long word: nothing sensible to repeat
  const rest = tail.slice(wordBreak).trimStart();
  return rest ? rest + chunk.slice(trimmed.length) : '';
}

// Returns [{ index, text }] in reading order. Every chunk has at most `chunkSize` characters.
export function chunkText(text, { chunkSize = 1000, overlap = 150 } = {}) {
  if (!Number.isInteger(chunkSize) || chunkSize < 10) {
    throw new RangeError('chunkSize must be an integer of at least 10');
  }
  if (!Number.isInteger(overlap) || overlap < 0 || overlap >= chunkSize / 2) {
    throw new RangeError('overlap must be an integer from 0 to less than half of chunkSize');
  }
  if (typeof text !== 'string' || text.trim() === '') return [];

  const pieces = splitIntoPieces(text, chunkSize);
  const chunks = [];

  let current = '';
  let hasNewText = false; // false while `current` holds only overlap from the previous chunk

  const finishChunk = () => {
    const finished = current.trim();
    if (finished) chunks.push(finished);
  };

  for (const piece of pieces) {
    if (hasNewText && current.length + piece.length > chunkSize) {
      finishChunk();
      current = overlapTail(current, overlap);
      hasNewText = false;
      // Not enough room for the overlap plus this piece: start clean instead.
      if (current.length + piece.length > chunkSize) current = '';
    }
    current += piece;
    hasNewText = true;
  }
  if (hasNewText) finishChunk();

  return chunks.map((chunkTextValue, index) => ({ index, text: chunkTextValue }));
}
