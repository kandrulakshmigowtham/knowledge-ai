import { getAiHealth, getHealth, getStats, listItems } from '../services/api.js';
import { useFetch } from '../hooks/useFetch.js';
import { describeError } from '../utils/errors.js';
import { formatNumber } from '../utils/format.js';
import { paths } from '../utils/routes.js';
import Alert from '../components/Alert.jsx';
import Button from '../components/Button.jsx';
import EmptyState from '../components/EmptyState.jsx';
import ItemRow from '../components/ItemRow.jsx';
import LinkButton from '../components/LinkButton.jsx';
import Spinner from '../components/Spinner.jsx';
import StatCard from '../components/StatCard.jsx';

const hasBusyItems = (stats) => stats.items.byStatus.pending + stats.items.byStatus.processing > 0;

function ServiceStatus({ label, state, detail }) {
  const colors = { ok: 'bg-emerald-500', warn: 'bg-amber-500', down: 'bg-red-500', checking: 'bg-slate-300' };

  return (
    <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4">
      <span aria-hidden="true" className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${colors[state]}`} />
      <div>
        <p className="text-sm font-semibold text-slate-800">{label}</p>
        <p className="text-sm text-slate-600">{detail}</p>
      </div>
    </div>
  );
}

function aiDescription(ai) {
  if (ai.loading) return { state: 'checking', detail: 'Checking…' };
  if (ai.error || !ai.data) return { state: 'down', detail: 'Unknown (backend unreachable)' };

  const { status, models } = ai.data;
  if (status === 'ready') {
    return { state: 'ok', detail: `Ready: ${models.embedding.name} and ${models.chat.name}` };
  }
  if (status === 'models_missing') {
    const missing = [models.embedding, models.chat].filter((m) => !m.installed).map((m) => `ollama pull ${m.name}`);
    return { state: 'warn', detail: `Ollama is running but a model is missing. Run: ${missing.join(' and ')}` };
  }
  return { state: 'down', detail: 'Ollama is not reachable. Start the Ollama app.' };
}

export default function DashboardPage() {
  const stats = useFetch(getStats, 'stats', { shouldPoll: hasBusyItems });
  const recent = useFetch(() => listItems({ limit: 5 }), 'recent', {
    shouldPoll: (result) => result.data.some((item) => item.status === 'pending' || item.status === 'processing'),
  });
  const health = useFetch(getHealth, 'health');
  const ai = useFetch(getAiHealth, 'ai');

  const aiStatus = aiDescription(ai);
  const backendStatus = health.loading
    ? { state: 'checking', detail: 'Checking…' }
    : health.error
      ? { state: 'down', detail: describeError(health.error).message }
      : { state: 'ok', detail: `Connected, database ${health.data.database}` };

  const retryAll = () => {
    stats.reload();
    recent.reload();
    health.reload();
    ai.reload();
  };

  const s = stats.data;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
        <p className="mt-1 text-sm text-slate-600">What you have saved and whether everything is running.</p>
      </div>

      <section aria-label="System status" className="grid gap-3 sm:grid-cols-2">
        <ServiceStatus label="Backend" {...backendStatus} />
        <ServiceStatus label="Local AI (Ollama)" {...aiStatus} />
      </section>

      {stats.error && !s && (
        <Alert
          tone="error"
          title="Could not load your statistics"
          action={
            <Button variant="secondary" onClick={retryAll}>
              Try again
            </Button>
          }
        >
          {describeError(stats.error).message}
        </Alert>
      )}

      {stats.loading && <Spinner label="Loading your knowledge…" />}

      {s && s.items.total === 0 && (
        <EmptyState
          title="Nothing saved yet"
          action={<LinkButton href={paths.add}>Add your first note or web page</LinkButton>}
        >
          Save a note or a web page and you will be able to ask questions about it.
        </EmptyState>
      )}

      {s && s.items.total > 0 && (
        <>
          <section aria-label="Statistics" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Saved items" value={formatNumber(s.items.total)} hint={`${s.items.bySourceType.note} notes · ${s.items.bySourceType.url} web pages`} />
            <StatCard label="Ready to search" value={formatNumber(s.items.byStatus.completed)} />
            <StatCard
              label="Being processed"
              value={formatNumber(s.items.byStatus.pending + s.items.byStatus.processing)}
              hint="Updates automatically"
            />
            <StatCard
              label="Failed"
              value={formatNumber(s.items.byStatus.failed)}
              tone={s.items.byStatus.failed > 0 ? 'danger' : 'default'}
              hint={s.items.byStatus.failed > 0 ? 'Open the library to retry' : undefined}
            />
          </section>
          <p className="text-sm text-slate-600">
            {formatNumber(s.chunks.embedded)} of {formatNumber(s.chunks.total)} text chunks are searchable.
          </p>

          <section aria-label="Recently added">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-semibold">Recently added</h2>
              <a href={paths.library} className="text-sm font-medium text-indigo-700 hover:underline">
                View all
              </a>
            </div>
            {recent.data && (
              <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                {recent.data.data.map((item) => (
                  <ItemRow key={item.id} item={item} />
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
