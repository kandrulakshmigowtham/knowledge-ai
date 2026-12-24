const STATUS = {
  pending: { label: 'Queued', classes: 'bg-amber-100 text-amber-800', busy: true },
  processing: { label: 'Processing', classes: 'bg-sky-100 text-sky-800', busy: true },
  completed: { label: 'Ready', classes: 'bg-emerald-100 text-emerald-800', busy: false },
  failed: { label: 'Failed', classes: 'bg-red-100 text-red-800', busy: false },
};

export default function StatusBadge({ status }) {
  const known = STATUS[status] ?? { label: status, classes: 'bg-slate-100 text-slate-700', busy: false };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${known.classes}`}
    >
      {known.busy && <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />}
      {known.label}
    </span>
  );
}
