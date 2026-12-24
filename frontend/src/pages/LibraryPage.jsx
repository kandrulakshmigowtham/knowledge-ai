import { useState } from 'react';
import { deleteItem, listItems } from '../services/api.js';
import { useDebouncedValue } from '../hooks/useDebouncedValue.js';
import { useFetch } from '../hooks/useFetch.js';
import { describeError } from '../utils/errors.js';
import { isBusyStatus } from '../utils/status.js';
import { paths } from '../utils/routes.js';
import Alert from '../components/Alert.jsx';
import Button from '../components/Button.jsx';
import EmptyState from '../components/EmptyState.jsx';
import ItemRow from '../components/ItemRow.jsx';
import LinkButton from '../components/LinkButton.jsx';
import Pagination from '../components/Pagination.jsx';
import Spinner from '../components/Spinner.jsx';

const PAGE_SIZE = 10;

const selectClasses =
  'rounded-lg border-0 px-3 py-2 text-sm text-slate-700 ring-1 ring-inset ring-slate-300 focus:ring-2 focus:ring-indigo-600';

export default function LibraryPage() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [type, setType] = useState('');
  const [offset, setOffset] = useState(0);
  const [actionError, setActionError] = useState(null);

  const query = useDebouncedValue(search.trim(), 300);
  const filtersActive = Boolean(query || status || type);

  const params = {
    limit: PAGE_SIZE,
    offset,
    ...(query ? { q: query } : {}),
    ...(status ? { status } : {}),
    ...(type ? { sourceType: type } : {}),
  };

  const { data, error, loading, reload } = useFetch(() => listItems(params), JSON.stringify(params), {
    shouldPoll: (result) => result.data.some((item) => isBusyStatus(item.status)),
  });

  const changeFilter = (setter) => (event) => {
    setter(event.target.value);
    setOffset(0);
  };

  const clearFilters = () => {
    setSearch('');
    setStatus('');
    setType('');
    setOffset(0);
  };

  async function handleDelete(item) {
    setActionError(null);
    try {
      await deleteItem(item.id);
      if (data.data.length === 1 && offset > 0) setOffset(Math.max(0, offset - PAGE_SIZE));
      else reload();
    } catch (err) {
      setActionError(describeError(err).message);
    }
  }

  const items = data?.data ?? [];
  const total = data?.meta.total ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Library</h1>
          <p className="mt-1 text-sm text-slate-600">Everything you have saved.</p>
        </div>
        <LinkButton href={paths.add}>Add knowledge</LinkButton>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="flex-1">
          <label htmlFor="library-search" className="sr-only">
            Search titles
          </label>
          <input
            id="library-search"
            type="search"
            placeholder="Search titles…"
            maxLength={200}
            className="block w-full rounded-lg border-0 px-3 py-2 text-sm ring-1 ring-inset ring-slate-300 placeholder:text-slate-400 focus:ring-2 focus:ring-indigo-600"
            value={search}
            onChange={changeFilter(setSearch)}
          />
        </div>
        <label className="sr-only" htmlFor="library-status">
          Filter by status
        </label>
        <select id="library-status" className={selectClasses} value={status} onChange={changeFilter(setStatus)}>
          <option value="">All statuses</option>
          <option value="completed">Ready</option>
          <option value="pending">Queued</option>
          <option value="processing">Processing</option>
          <option value="failed">Failed</option>
        </select>
        <label className="sr-only" htmlFor="library-type">
          Filter by type
        </label>
        <select id="library-type" className={selectClasses} value={type} onChange={changeFilter(setType)}>
          <option value="">All types</option>
          <option value="note">Notes</option>
          <option value="url">Web pages</option>
        </select>
      </div>

      {actionError && (
        <Alert tone="error" title="Could not delete the item">
          {actionError}
        </Alert>
      )}

      {error && (
        <Alert
          tone="error"
          title="Could not load your library"
          action={
            <Button variant="secondary" onClick={reload}>
              Try again
            </Button>
          }
        >
          {describeError(error).message}
        </Alert>
      )}

      {loading && <Spinner label="Loading your library…" />}

      {!loading && data && items.length === 0 && !filtersActive && (
        <EmptyState title="Your library is empty" action={<LinkButton href={paths.add}>Add your first item</LinkButton>}>
          Notes and web pages you save will appear here.
        </EmptyState>
      )}

      {!loading && data && items.length === 0 && filtersActive && (
        <EmptyState
          title="Nothing matches"
          action={
            <Button variant="secondary" onClick={clearFilters}>
              Clear search and filters
            </Button>
          }
        >
          Try different words or remove a filter.
        </EmptyState>
      )}

      {items.length > 0 && (
        <>
          <ul aria-label="Saved items" className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
            {items.map((item) => (
              <ItemRow key={item.id} item={item} onDelete={handleDelete} />
            ))}
          </ul>
          <Pagination total={total} limit={PAGE_SIZE} offset={offset} onChange={setOffset} />
        </>
      )}
    </div>
  );
}
