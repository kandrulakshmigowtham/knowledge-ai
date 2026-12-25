import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import App from './App.jsx';
import { getAiHealth, getHealth, getItem, getStats, listItems } from './services/api.js';
import { listResponse, makeDetail, makeItem, makeStats } from './test/fixtures.js';

vi.mock('./services/api.js');

beforeEach(() => {
  vi.resetAllMocks();
  getHealth.mockResolvedValue({ status: 'ok', database: 'up' });
  getAiHealth.mockResolvedValue({ status: 'unavailable', models: { embedding: { name: 'e' }, chat: { name: 'c' } } });
  getStats.mockResolvedValue(makeStats());
  listItems.mockResolvedValue(listResponse([makeItem({ title: 'Listed' })]));
});

// Renders the app and waits until the dashboard has received all four of its answers
// (status, Ollama, statistics and recent items), so nothing is still loading when a test
// moves to another screen.
async function renderApp() {
  render(<App />);
  await screen.findByRole('region', { name: 'Statistics' });
  await screen.findByText('Listed');
  await screen.findByText(/Connected, database up/);
  await screen.findByText(/Ollama is not reachable/);
}

const go = (hash) => act(() => {
  window.location.hash = hash;
});

describe('App', () => {
  it('starts on the dashboard', async () => {
    await renderApp();
    expect(screen.getByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
  });

  it('follows the address in the browser', async () => {
    await renderApp();
    await screen.findByRole('heading', { name: 'Dashboard' });

    await go('#/add');
    expect(await screen.findByRole('heading', { name: 'Add knowledge' })).toBeInTheDocument();

    await go('#/library');
    expect(await screen.findByRole('heading', { name: 'Library' })).toBeInTheDocument();
    expect(await screen.findByText('Listed')).toBeInTheDocument();
  });

  it('opens the assistant', async () => {
    await renderApp();

    await go('#/assistant');

    expect(await screen.findByRole('heading', { name: 'AI Assistant' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'AI Assistant' })).toHaveAttribute('aria-current', 'page');
  });

  it('opens an item', async () => {
    const item = makeDetail({ title: 'Opened' });
    getItem.mockResolvedValue(item);
    await renderApp();

    await go(`#/library/${item.id}`);

    expect(await screen.findByRole('heading', { name: 'Opened' })).toBeInTheDocument();
  });

  it('shows a not-found page for an unknown address', async () => {
    await renderApp();

    await go('#/nowhere');

    expect(await screen.findByText(/page not found/i)).toBeInTheDocument();
  });
});
