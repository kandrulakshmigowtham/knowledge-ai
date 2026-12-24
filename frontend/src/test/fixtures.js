let counter = 0;

const pad = (n) => String(n).padStart(12, '0');

// A saved item as the backend returns it in lists.
export function makeItem(overrides = {}) {
  counter += 1;
  return {
    id: `00000000-0000-4000-8000-${pad(counter)}`,
    title: `Item ${counter}`,
    sourceType: 'note',
    sourceUrl: null,
    status: 'completed',
    errorMessage: null,
    metadata: { charCount: 120, wordCount: 20 },
    createdAt: '2026-12-20T10:30:00.000Z',
    updatedAt: '2026-12-20T10:31:00.000Z',
    ...overrides,
  };
}

// The same item with the extra fields of the detail view.
export function makeDetail(overrides = {}) {
  return { ...makeItem(), originalContent: 'The saved text.', chunkCount: 1, ...overrides };
}

export const listResponse = (items, total = items.length, offset = 0) => ({
  data: items,
  meta: { total, limit: 10, offset },
});

export function makeStats(overrides = {}) {
  return {
    items: {
      total: 5,
      byStatus: { pending: 1, processing: 0, completed: 3, failed: 1 },
      bySourceType: { note: 3, url: 2 },
    },
    chunks: { total: 40, embedded: 38 },
    ...overrides,
  };
}

// What axios throws when the backend answers with an error.
export function apiError(status, code, message, details) {
  return { response: { status, data: { error: { code, message, ...(details ? { details } : {}) } } } };
}

export const networkError = () => ({ request: {}, code: 'ERR_NETWORK', message: 'Network Error' });
