const LABELS = { note: 'Note', url: 'Web page' };

export default function TypeBadge({ type }) {
  return (
    <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
      {LABELS[type] ?? type}
    </span>
  );
}
