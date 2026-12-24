// Screens are addressed with the part of the web address after "#", so the browser's back
// button, refresh and bookmarks work without a routing library.
//   #/            dashboard
//   #/add         add knowledge
//   #/library     knowledge library
//   #/library/ID  one item
//   #/assistant   ask questions
export function parseRoute(hash) {
  const path = (hash || '').replace(/^#/, '').replace(/\/+$/, '') || '/';

  if (path === '/') return { name: 'dashboard' };
  if (path === '/add') return { name: 'add' };
  if (path === '/library') return { name: 'library' };
  if (path === '/assistant') return { name: 'assistant' };

  const item = path.match(/^\/library\/([0-9a-fA-F-]{36})$/);
  if (item) return { name: 'item', id: item[1] };

  return { name: 'notFound' };
}

export const paths = {
  dashboard: '#/',
  add: '#/add',
  library: '#/library',
  assistant: '#/assistant',
  item: (id) => `#/library/${id}`,
};
