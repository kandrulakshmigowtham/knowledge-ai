import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import App from './App.jsx';
import { getAiHealth, getHealth, getItem, getStats, listItems } from './services/api.js';
import { listResponse, makeDetail, makeItem, makeStats } from './test/fixtures.js';

vi.mock('./services/api.js');

beforeEach(() => {
  vi.resetAllMocks();
  getHealth.mockResolvedValue({ status: 'ok', database: 'connected' });
  getAiHealth.mockResolvedValue({ status: 'unavailable', models: { embedding: { name: 'e' }, chat: { name: 'c' } } });
  getStats.mockResolvedValue(makeStats());
  listItems.mockResolvedValue(listResponse([makeItem({ title: 'Listed' })]));
});

const go = (hash) => act(() => {
  window.location.hash = hash;
});

describe('App', () => {
  it('starts on the dashboard', async () => {
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
  });

  it('follows the address in the browser', async () => {
    render(<App />);
    await screen.findByRole('heading', { name: 'Dashboard' });

    await go('#/add');
    expect(await screen.findByRole('heading', { name: 'Add knowledge' })).toBeInTheDocument();

    await go('#/library');
    expect(await screen.findByRole('heading', { name: 'Library' })).toBeInTheDocument();
    expect(await screen.findByText('Listed')).toBeInTheDocument();
  });

  it('opens the assistant', async () => {
    render(<App />);

    await go('#/assistant');

    expect(await screen.findByRole('heading', { name: 'AI Assistant' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'AI Assistant' })).toHaveAttribute('aria-current', 'page');
  });

  it('opens an item', async () => {
    const item = makeDetail({ title: 'Opened' });
    getItem.mockResolvedValue(item);
    render(<App />);

    await go(`#/library/${item.id}`);

    expect(await screen.findByRole('heading', { name: 'Opened' })).toBeInTheDocument();
  });

  it('shows a not-found page for an unknown address', async () => {
    render(<App />);

    await go('#/nowhere');

    expect(await screen.findByText(/page not found/i)).toBeInTheDocument();
  });
});
