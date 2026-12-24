import StatusBadge from './StatusBadge.jsx';
import TypeBadge from './TypeBadge.jsx';
import DeleteButton from './DeleteButton.jsx';
import { formatDateTime, plural } from '../utils/format.js';
import { paths } from '../utils/routes.js';

// One saved item in a list. `onDelete` is optional: the dashboard list has no delete button.
export default function ItemRow({ item, onDelete }) {
  const words = item.metadata?.wordCount;

  return (
    <li className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <a
          href={paths.item(item.id)}
          className="block truncate text-sm font-semibold text-slate-900 hover:text-indigo-700 focus-visible:outline-2 focus-visible:outline-indigo-600"
        >
          {item.title}
        </a>
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
          <TypeBadge type={item.sourceType} />
          <StatusBadge status={item.status} />
          <span>{formatDateTime(item.createdAt)}</span>
          {typeof words === 'number' && <span>· {plural(words, 'word')}</span>}
        </div>
        {item.status === 'failed' && item.errorMessage && (
          <p className="mt-1.5 text-xs text-red-700">{item.errorMessage}</p>
        )}
      </div>
      {onDelete && (
        <div className="shrink-0">
          <DeleteButton size="small" onDelete={() => onDelete(item)} />
        </div>
      )}
    </li>
  );
}
