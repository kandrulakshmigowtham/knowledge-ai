import { useState } from 'react';
import Button from './Button.jsx';

// Deleting cannot be undone, so the first click only asks "Are you sure?".
export default function DeleteButton({ onDelete, label = 'Delete', busy = false, size = 'normal' }) {
  const [confirming, setConfirming] = useState(false);
  const small = size === 'small' ? '!px-2.5 !py-1 text-xs' : '';

  if (!confirming) {
    return (
      <Button variant="ghost" className={`text-red-600 hover:!bg-red-50 ${small}`} onClick={() => setConfirming(true)}>
        {label}
      </Button>
    );
  }

  return (
    <span className="inline-flex items-center gap-2" role="group" aria-label="Confirm deletion">
      <span className="text-sm text-slate-600">Delete permanently?</span>
      <Button
        variant="danger"
        className={small}
        disabled={busy}
        onClick={async () => {
          await onDelete();
          setConfirming(false);
        }}
      >
        {busy ? 'Deleting…' : 'Yes, delete'}
      </Button>
      <Button variant="secondary" className={small} disabled={busy} onClick={() => setConfirming(false)}>
        Cancel
      </Button>
    </span>
  );
}
