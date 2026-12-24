import { paths } from '../utils/routes.js';

const NAV = [
  { name: 'dashboard', label: 'Dashboard', href: paths.dashboard },
  { name: 'add', label: 'Add knowledge', href: paths.add },
  { name: 'library', label: 'Library', href: paths.library },
  { name: 'assistant', label: 'AI Assistant', href: paths.assistant },
];

// The page frame: brand, navigation and the content area.
// `active` is the name of the current route; item pages count as part of the library.
export default function Layout({ active, children }) {
  const current = active === 'item' ? 'library' : active;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <a href={paths.dashboard} className="text-lg font-semibold tracking-tight">
            Knowledge<span className="text-indigo-600">AI</span>
          </a>
          <nav aria-label="Main" className="flex gap-1">
            {NAV.map((entry) => (
              <a
                key={entry.name}
                href={entry.href}
                aria-current={current === entry.name ? 'page' : undefined}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-indigo-600 ${
                  current === entry.name
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {entry.label}
              </a>
            ))}
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-8">{children}</main>
    </div>
  );
}
