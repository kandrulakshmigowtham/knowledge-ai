// Cleans user-supplied text before it is stored or chunked.
export function normalizeText(input) {
  return input
    .replace(/\r\n?/g, '\n') // Windows/old Mac line endings -> \n
    .replace(/\u0000/g, '') // Postgres TEXT cannot store NUL characters
    .replace(/[ \t]+\n/g, '\n') // trailing spaces on a line
    .replace(/\n{3,}/g, '\n\n') // at most one blank line in a row
    .trim();
}

// Uses the first non-empty line as a title, shortened if needed.
export function deriveTitle(content, maxLength = 80) {
  const firstLine =
    content
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? '';

  if (!firstLine) return 'Untitled note';
  if (firstLine.length <= maxLength) return firstLine;
  return `${firstLine.slice(0, maxLength - 3).trimEnd()}...`;
}

export function countWords(text) {
  return text.split(/\s+/).filter(Boolean).length;
}
