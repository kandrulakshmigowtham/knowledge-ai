import { useState } from 'react';
import { deleteItem, getItem, retryItem } from '../services/api.js';
import { useFetch } from '../hooks/useFetch.js';
import { describeError } from '../utils/errors.js';
import { formatDateTime, formatNumber, isHttpUrl } from '../utils/format.js';
import { isBusyStatus } from '../utils/status.js';
import { paths } from '../utils/routes.js';
import Alert from '../components/Alert.jsx';
import Button from '../components/Button.jsx';
import DeleteButton from '../components/DeleteButton.jsx';
import EmptyState from '../components/EmptyState.jsx';
import LinkButton from '../components/LinkButton.jsx';
import Spinner from '../components/Spinner.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import TypeBadge from '../components/TypeBadge.jsx';

function Detail({ label, children }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-slate-800">{children}</dd>
    </div>
  );
}

export default function ItemDetailPage({ id }) {
  const { data: item, error, loading, reload } = useFetch(() => getItem(id), id, {
    shouldPoll: (current) => isBusyStatus(current.status),
  });
  const [actionError, setActionError] = useState(null);
  const [working, setWorking] = useState(false);

  async function handleRetry() {
    setActionError(null);
    setWorking(true);
    try {
      await retryItem(id);
      reload();
    } catch (err) {
      setActionError(describeError(err).message);
    } finally {
      setWorking(false);
    }
  }

  async function handleDelete() {
    setActionError(null);
    setWorking(true);
    try {
      await deleteItem(id);
      window.location.hash = paths.library;
    } catch (err) {
      setActionError(describeError(err).message);
      setWorking(false);
    }
  }

  if (loading) return <Spinner label="Loading item…" />;

  if (!item) {
    const problem = describeError(error);
    return (
      <EmptyState
        title={problem.status === 404 ? 'Item not found' : 'Could not load this item'}
        action={<LinkButton href={paths.library}>Back to the library</LinkButton>}
      >
        {problem.status === 404 ? 'It may have been deleted.' : problem.message}
      </EmptyState>
    );
  }

  const { metadata = {} } = item;

  return (
    <div className="space-y-6">
      <a href={paths.library} className="text-sm font-medium text-indigo-700 hover:underline">
        ← Back to the library
      </a>

      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-semibold tracking-tight">{item.title}</h1>
          <div className="mt-2 flex items-center gap-2">
            <TypeBadge type={item.sourceType} />
            <StatusBadge status={item.status} />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {item.status === 'failed' && (
            <Button onClick={handleRetry} disabled={working}>
              Retry processing
            </Button>
          )}
          <DeleteButton onDelete={handleDelete} busy={working} />
        </div>
      </div>

      {actionError && (
        <Alert tone="error" title="That did not work">
          {actionError}
        </Alert>
      )}

      {error && (
        <Alert tone="warning" title="Could not refresh">
          {describeError(error).message}
        </Alert>
      )}

      {isBusyStatus(item.status) && (
        <Alert tone="info" title="Still being processed">
          This item cannot be searched yet. This page updates by itself.
        </Alert>
      )}

      {item.status === 'failed' && (
        <Alert tone="error" title="Processing failed">
          {item.errorMessage || 'Something went wrong while processing this item.'}
        </Alert>
      )}

      <dl className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-2">
        {item.sourceUrl && (
          <Detail label="Source">
            {isHttpUrl(item.sourceUrl) ? (
              <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-indigo-700 hover:underline">
                {item.sourceUrl}
              </a>
            ) : (
              item.sourceUrl
            )}
          </Detail>
        )}
        <Detail label="Saved">{formatDateTime(item.createdAt)}</Detail>
        {typeof metadata.wordCount === 'number' && <Detail label="Words">{formatNumber(metadata.wordCount)}</Detail>}
        {typeof metadata.charCount === 'number' && <Detail label="Characters">{formatNumber(metadata.charCount)}</Detail>}
        <Detail label="Searchable chunks">{formatNumber(item.chunkCount)}</Detail>
        {metadata.truncated && <Detail label="Note">The page was very long, so only the first part was saved.</Detail>}
      </dl>

      <section aria-label="Saved text">
        <h2 className="mb-2 text-base font-semibold">Saved text</h2>
        <pre className="max-h-[32rem] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-slate-200 bg-white p-5 font-sans text-sm leading-relaxed text-slate-800">
          {item.originalContent}
        </pre>
      </section>
    </div>
  );
}
