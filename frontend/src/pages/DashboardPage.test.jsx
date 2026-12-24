import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DashboardPage from './DashboardPage.jsx';
import { getAiHealth, getHealth, getStats, listItems } from '../services/api.js';
import { apiError, listResponse, makeItem, makeStats, networkError } from '../test/fixtures.js';

vi.mock('../services/api.js');

const readyAi = {
  status: 'ready',
  models: { embedding: { name: 'nomic-embed-text', installed: true }, chat: { name: 'llama3.2:3b', installed: true } },
};

beforeEach(() => {
  vi.resetAllMocks();
  getHealth.mockResolvedValue({ status: 'ok', database: 'connected' });
  getAiHealth.mockResolvedValue(readyAi);
  getStats.mockResolvedValue(makeStats());
  listItems.mockResolvedValue(listResponse([makeItem({ title: 'Pgvector notes' })]));
});

describe('DashboardPage', () => {
  it('shows the statistics and the recent items', async () => {
    render(<DashboardPage />);

    const stats = await screen.findByRole('region', { name: 'Statistics' });
    expect(within(stats).getByText('Saved items')).toBeInTheDocument();
    expect(within(stats).getByText('3 notes · 2 web pages')).toBeInTheDocument();
    expect(screen.getByText(/38 of 40 text chunks are searchable/)).toBeInTheDocument();
    expect(await screen.findByText('Pgvector notes')).toBeInTheDocument();
    expect(listItems).toHaveBeenCalledWith({ limit: 5 });
  });

  it('shows that the backend and Ollama are running', async () => {
    render(<DashboardPage />);

    expect(await screen.findByText('Connected, database connected')).toBeInTheDocument();
    expect(await screen.findByText('Ready: nomic-embed-text and llama3.2:3b')).toBeInTheDocument();
  });

  it('tells the user which model to pull when one is missing', async () => {
    getAiHealth.mockResolvedValue({
      status: 'models_missing',
      models: { embedding: { name: 'nomic-embed-text', installed: false }, chat: { name: 'llama3.2:3b', installed: true } },
    });
    render(<DashboardPage />);

    expect(await screen.findByText(/ollama pull nomic-embed-text/)).toBeInTheDocument();
    expect(screen.queryByText(/ollama pull llama3.2:3b/)).not.toBeInTheDocument();
  });

  it('tells the user to start Ollama when it is not reachable', async () => {
    getAiHealth.mockResolvedValue({ status: 'unavailable', models: readyAi.models });
    render(<DashboardPage />);

    expect(await screen.findByText(/Ollama is not reachable/)).toBeInTheDocument();
  });

  it('shows an empty state when nothing is saved', async () => {
    getStats.mockResolvedValue(
      makeStats({
        items: { total: 0, byStatus: { pending: 0, processing: 0, completed: 0, failed: 0 }, bySourceType: { note: 0, url: 0 } },
      })
    );
    render(<DashboardPage />);

    expect(await screen.findByText('Nothing saved yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /add your first/i })).toHaveAttribute('href', '#/add');
  });

  it('shows the backend problem and lets the user try again', async () => {
    getStats.mockRejectedValueOnce(networkError());
    getHealth.mockRejectedValueOnce(networkError());
    const user = userEvent.setup();
    render(<DashboardPage />);

    expect(await screen.findByText('Could not load your statistics')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('region', { name: 'Statistics' })).toBeInTheDocument();
  });

  it('marks failed items so the user notices', async () => {
    render(<DashboardPage />);

    expect(await screen.findByText('Open the library to retry')).toBeInTheDocument();
  });

  it('does not show a server error code as the message', async () => {
    getStats.mockRejectedValue(apiError(500, 'INTERNAL_ERROR', 'Something went wrong'));
    render(<DashboardPage />);

    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
  });

  it('keeps refreshing while items are being processed', async () => {
    getStats.mockResolvedValue(
      makeStats({ items: { total: 1, byStatus: { pending: 1, processing: 0, completed: 0, failed: 0 }, bySourceType: { note: 1, url: 0 } } })
    );
    render(<DashboardPage />);
    await screen.findByText('Being processed');

    await waitFor(() => expect(getStats.mock.calls.length).toBeGreaterThan(1), { timeout: 5000 });
  }, 8000);
});
