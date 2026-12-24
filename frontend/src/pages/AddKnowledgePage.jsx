import { useState } from 'react';
import { saveNote, saveUrl } from '../services/api.js';
import { describeError } from '../utils/errors.js';
import { isHttpUrl } from '../utils/format.js';
import { paths } from '../utils/routes.js';
import Alert from '../components/Alert.jsx';
import Button from '../components/Button.jsx';

// The same limits as the backend, so mistakes are caught before anything is sent.
const LIMITS = { title: 200, note: 50000, url: 2048 };

const inputClasses =
  'block w-full rounded-lg border-0 px-3 py-2 text-sm text-slate-900 ring-1 ring-inset ring-slate-300 placeholder:text-slate-400 focus:ring-2 focus:ring-indigo-600';

function Field({ id, label, hint, error, children }) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-slate-800">
        {label}
      </label>
      <div className="mt-1.5">{children}</div>
      {error ? (
        <p id={`${id}-error`} className="mt-1.5 text-sm text-red-700">
          {error}
        </p>
      ) : (
        hint && <p className="mt-1.5 text-xs text-slate-500">{hint}</p>
      )}
    </div>
  );
}

function Result({ result }) {
  if (!result) return null;

  if (result.kind === 'saved') {
    return (
      <Alert tone="success" title="Saved">
        “{result.title}” is being processed. It will be ready to search in a moment.{' '}
        <a href={paths.item(result.id)} className="font-medium underline">
          View it in the library
        </a>
      </Alert>
    );
  }

  if (result.kind === 'duplicate') {
    return (
      <Alert tone="warning" title="Already saved">
        This web page is already in your library.{' '}
        {result.existingId && (
          <a href={paths.item(result.existingId)} className="font-medium underline">
            Open it
          </a>
        )}
      </Alert>
    );
  }

  return (
    <Alert tone="error" title="Could not save">
      {result.message}
    </Alert>
  );
}

function NoteForm({ onResult }) {
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  async function submit(event) {
    event.preventDefault();
    const text = content.trim();

    if (text === '') return setError('Write something to save.');
    if (text.length > LIMITS.note) return setError(`The note is too long. The limit is ${LIMITS.note.toLocaleString()} characters.`);
    setError(null);

    setSaving(true);
    try {
      const item = await saveNote({ title: title.trim(), content });
      onResult({ kind: 'saved', id: item.id, title: item.title });
      setTitle('');
      setContent('');
    } catch (err) {
      onResult({ kind: 'error', message: describeError(err).message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <Field id="note-title" label="Title (optional)" hint="Leave it empty to use the first words of the note.">
        <input
          id="note-title"
          className={inputClasses}
          value={title}
          maxLength={LIMITS.title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </Field>
      <Field
        id="note-content"
        label="Note"
        error={error}
        hint={`${content.length.toLocaleString()} / ${LIMITS.note.toLocaleString()} characters`}
      >
        <textarea
          id="note-content"
          rows={10}
          className={inputClasses}
          value={content}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? 'note-content-error' : undefined}
          onChange={(e) => setContent(e.target.value)}
        />
      </Field>
      <Button type="submit" disabled={saving}>
        {saving ? 'Saving…' : 'Save note'}
      </Button>
    </form>
  );
}

function UrlForm({ onResult }) {
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  async function submit(event) {
    event.preventDefault();
    const address = url.trim();

    if (address === '') return setError('Enter the address of a web page.');
    if (!isHttpUrl(address)) return setError('The address must start with http:// or https://');
    if (address.length > LIMITS.url) return setError('That address is too long.');
    setError(null);

    setSaving(true);
    try {
      const item = await saveUrl({ url: address, title: title.trim() });
      onResult({ kind: 'saved', id: item.id, title: item.title });
      setUrl('');
      setTitle('');
    } catch (err) {
      const problem = describeError(err);
      if (problem.code === 'DUPLICATE_URL') {
        onResult({ kind: 'duplicate', existingId: problem.details?.existingItemId });
      } else {
        onResult({ kind: 'error', message: problem.message });
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <Field
        id="page-url"
        label="Web page address"
        error={error}
        hint="Public pages only. The text is fetched and saved; images and scripts are ignored."
      >
        <input
          id="page-url"
          inputMode="url"
          autoComplete="off"
          placeholder="https://example.com/article"
          className={inputClasses}
          value={url}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? 'page-url-error' : undefined}
          onChange={(e) => setUrl(e.target.value)}
        />
      </Field>
      <Field id="page-title" label="Title (optional)" hint="Leave it empty to use the page's own title.">
        <input
          id="page-title"
          className={inputClasses}
          value={title}
          maxLength={LIMITS.title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </Field>
      <Button type="submit" disabled={saving}>
        {saving ? 'Fetching the page…' : 'Save web page'}
      </Button>
    </form>
  );
}

export default function AddKnowledgePage() {
  const [tab, setTab] = useState('note');
  const [result, setResult] = useState(null);

  const switchTab = (next) => {
    setTab(next);
    setResult(null);
  };

  const tabClasses = (name) =>
    `rounded-lg px-3.5 py-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-indigo-600 ${
      tab === name ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-100'
    }`;

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Add knowledge</h1>
        <p className="mt-1 text-sm text-slate-600">Save a note or a web page, then ask questions about it.</p>
      </div>

      <div role="tablist" aria-label="What to save" className="flex gap-2">
        <button type="button" role="tab" aria-selected={tab === 'note'} className={tabClasses('note')} onClick={() => switchTab('note')}>
          Note
        </button>
        <button type="button" role="tab" aria-selected={tab === 'url'} className={tabClasses('url')} onClick={() => switchTab('url')}>
          Web page
        </button>
      </div>

      <Result result={result} />

      <div role="tabpanel" className="rounded-xl border border-slate-200 bg-white p-6">
        {tab === 'note' ? <NoteForm onResult={setResult} /> : <UrlForm onResult={setResult} />}
      </div>
    </div>
  );
}
