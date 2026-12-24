import { useEffect, useRef, useState } from 'react';
import { askQuestion } from '../services/api.js';
import { describeError } from '../utils/errors.js';
import { isHttpUrl } from '../utils/format.js';
import { paths } from '../utils/routes.js';
import Alert from '../components/Alert.jsx';
import Button from '../components/Button.jsx';
import TypeBadge from '../components/TypeBadge.jsx';

const MAX_QUESTION = 1000;
const STORAGE_KEY = 'knowledgeai.assistant';

// The last question and answer are kept for as long as the browser tab is open, so opening a
// source and coming back does not wipe them. Anything unexpected in storage is ignored.
function loadSaved() {
  try {
    const value = JSON.parse(sessionStorage.getItem(STORAGE_KEY));
    const result = value?.result;
    const resultOk =
      result === null ||
      (typeof result?.question === 'string' &&
        typeof result?.data?.answer === 'string' &&
        typeof result?.data?.answered === 'boolean' &&
        Array.isArray(result?.data?.sources));
    if (typeof value?.question === 'string' && resultOk) return value;
  } catch {
    // storage unavailable or not valid JSON
  }
  return null;
}

function save(state) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // storage unavailable or full: the screen still works, it just forgets
  }
}

const inputClasses =
  'block w-full rounded-lg border-0 px-3 py-2 text-sm text-slate-900 ring-1 ring-inset ring-slate-300 placeholder:text-slate-400 focus:ring-2 focus:ring-indigo-600';

// Shows the answer as plain text and turns [1] style markers into small badges.
// The text is never inserted as HTML.
function AnswerText({ text }) {
  const parts = text.split(/(\[\d+\])/g);

  return (
    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-800">
      {parts.map((part, index) =>
        /^\[\d+\]$/.test(part) ? (
          <span
            key={index}
            className="mx-0.5 inline-flex rounded bg-indigo-100 px-1 text-xs font-semibold text-indigo-700"
          >
            {part}
          </span>
        ) : (
          part
        )
      )}
    </p>
  );
}

function SourceCard({ source }) {
  return (
    <li className="rounded-lg border border-slate-200 bg-white p-4" aria-label={`Source ${source.number}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex rounded bg-indigo-100 px-1.5 text-xs font-semibold text-indigo-700">
          [{source.number}]
        </span>
        <a href={paths.item(source.itemId)} className="text-sm font-semibold text-slate-900 hover:text-indigo-700">
          {source.title}
        </a>
        <TypeBadge type={source.sourceType} />
        <span className="text-xs text-slate-500">
          Part {source.chunkIndex + 1} · {Math.round(source.score * 100)}% match
        </span>
        {!source.cited && <span className="text-xs italic text-slate-500">Retrieved, not cited</span>}
      </div>
      <blockquote className="mt-2 whitespace-pre-wrap break-words border-l-2 border-slate-200 pl-3 text-sm text-slate-600">
        {source.snippet}
      </blockquote>
      {isHttpUrl(source.sourceUrl) && (
        <a
          href={source.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-2 inline-block break-all text-xs text-indigo-700 hover:underline"
        >
          {source.sourceUrl}
        </a>
      )}
    </li>
  );
}

function Result({ result }) {
  const { answer, answered, sources } = result.data;
  const cited = sources.filter((s) => s.cited);
  const others = sources.filter((s) => !s.cited);

  return (
    <section aria-label="Answer" className="space-y-5">
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Question</p>
        <p className="mt-0.5 break-words text-sm font-medium text-slate-900">{result.question}</p>

        {answered ? (
          <>
            <p className="mt-4 text-xs font-medium uppercase tracking-wide text-slate-500">Answer</p>
            <div className="mt-1">
              <AnswerText text={answer} />
            </div>
            {result.meta?.model && <p className="mt-3 text-xs text-slate-500">Answered by {result.meta.model}, running on this computer.</p>}
          </>
        ) : (
          <div className="mt-4">
            <Alert tone="warning" title="Not enough information">
              {answer}
            </Alert>
          </div>
        )}
      </div>

      {cited.length > 0 && (
        <div>
          <h2 className="mb-2 text-base font-semibold">Sources used</h2>
          <ul className="space-y-3">
            {cited.map((source) => (
              <SourceCard key={source.number} source={source} />
            ))}
          </ul>
        </div>
      )}

      {others.length > 0 && (
        <div>
          <h2 className="mb-2 text-base font-semibold">{cited.length > 0 ? 'Also retrieved' : 'Retrieved passages'}</h2>
          <ul className="space-y-3">
            {others.map((source) => (
              <SourceCard key={source.number} source={source} />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

export default function AssistantPage() {
  const [saved] = useState(loadSaved);
  const [question, setQuestion] = useState(saved?.question ?? '');
  const [fieldError, setFieldError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [result, setResult] = useState(saved?.result ?? null);
  const [error, setError] = useState(null);
  const controllerRef = useRef(null);

  // Count the seconds while waiting, so a slow answer does not look like a frozen page.
  useEffect(() => {
    if (!loading) return undefined;
    const timer = setInterval(() => setSeconds((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [loading]);

  useEffect(() => {
    save({ question, result });
  }, [question, result]);

  // Leaving the screen cancels the question that is still running.
  useEffect(() => () => controllerRef.current?.abort(), []);

  async function submit(event) {
    event?.preventDefault();
    if (loading) return;

    const text = question.trim();
    if (text === '') return setFieldError('Type a question first.');
    if (text.length > MAX_QUESTION) {
      return setFieldError(`The question is too long. The limit is ${MAX_QUESTION.toLocaleString()} characters.`);
    }

    setFieldError(null);
    setError(null);
    setResult(null);
    setSeconds(0);
    setLoading(true);

    const controller = new AbortController();
    controllerRef.current = controller;

    try {
      const body = await askQuestion(text, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setResult({ question: text, data: body.data, meta: body.meta });
    } catch (err) {
      if (controller.signal.aborted || err?.code === 'ERR_CANCELED') return;
      setError(describeError(err));
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        setLoading(false);
      }
    }
  }

  function cancel() {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setLoading(false);
  }

  function clearAll() {
    setQuestion('');
    setFieldError(null);
    setError(null);
    setResult(null);
  }

  const onKeyDown = (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) submit(event);
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">AI Assistant</h1>
        <p className="mt-1 text-sm text-slate-600">
          Ask a question. The answer is written only from what you saved, and every statement points to its source.
        </p>
      </div>

      <form onSubmit={submit} noValidate className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
        <label htmlFor="question" className="block text-sm font-medium text-slate-800">
          Your question
        </label>
        <textarea
          id="question"
          rows={3}
          className={inputClasses}
          placeholder="For example: What is pgvector used for?"
          value={question}
          disabled={loading}
          aria-invalid={fieldError ? 'true' : undefined}
          aria-describedby={fieldError ? 'question-error' : 'question-hint'}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={onKeyDown}
        />
        {fieldError ? (
          <p id="question-error" className="text-sm text-red-700">
            {fieldError}
          </p>
        ) : (
          <p id="question-hint" className="text-xs text-slate-500">
            Press Ctrl + Enter to ask. Answers are written by a model on this computer and can take up to a minute.
          </p>
        )}
        <div className="flex items-center gap-2">
          <Button type="submit" disabled={loading}>
            {loading ? 'Thinking…' : 'Ask'}
          </Button>
          {loading && (
            <Button variant="secondary" onClick={cancel}>
              Cancel
            </Button>
          )}
          {!loading && (question !== '' || result) && (
            <Button variant="ghost" onClick={clearAll}>
              Clear
            </Button>
          )}
        </div>
      </form>

      {loading && (
        <div role="status" className="flex items-center gap-3 text-sm text-slate-600">
          <span
            aria-hidden="true"
            className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-indigo-600"
          />
          Searching your knowledge and writing an answer… {seconds}s
        </div>
      )}

      {error && (
        <Alert
          tone="error"
          title="Could not get an answer"
          action={
            <Button variant="secondary" onClick={submit}>
              Try again
            </Button>
          }
        >
          {error.message}
        </Alert>
      )}

      {result && <Result result={result} />}
    </div>
  );
}
