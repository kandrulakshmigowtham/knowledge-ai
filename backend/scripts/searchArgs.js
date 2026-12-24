// Reads the command line of: npm run search -- "your question" [--limit 8]
// The question may arrive as one argument or as separate words, and --limit may come
// before or after it. Returns { query, limit }, or throws an Error with a usage message.
const USAGE = 'Usage: npm run search -- "your question" [--limit 8]   (limit 1 to 20)';

export function parseSearchArgs(args, { defaultLimit = 8, maxLimit = 20 } = {}) {
  const words = [];
  let limit = defaultLimit;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--limit') {
      limit = Number(args[i + 1]);
      i += 1;
    } else if (arg.startsWith('--limit=')) {
      limit = Number(arg.slice('--limit='.length));
    } else {
      words.push(arg);
    }
  }

  const query = words.join(' ').trim();
  if (!query || !Number.isInteger(limit) || limit < 1 || limit > maxLimit) {
    throw new Error(USAGE);
  }
  return { query, limit };
}
