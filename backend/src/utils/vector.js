// Formats an embedding as the text pgvector reads: "[0.1,0.2,0.3]".
// Cast it in SQL with ::vector. Rejects anything that is not a list of finite numbers, so a
// bad value fails here with a clear error instead of inside the database.
export function toVectorLiteral(values) {
  if (!Array.isArray(values) || values.length === 0) {
    throw new TypeError('A vector must be a non-empty array of numbers');
  }
  for (const value of values) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new TypeError('A vector may only contain finite numbers');
    }
  }
  return `[${values.join(',')}]`;
}
