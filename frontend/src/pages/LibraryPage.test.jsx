import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LibraryPage from './LibraryPage.jsx';
import { deleteItem, listItems } from '../services/api.js';
import { apiError, listResponse, makeItem, networkError } from '../test/fixtures.js';

vi.mock('../services/api.js');

beforeEach(() => vi.resetAllMocks());

const lastParams = () => listItems.mock.calls.at(-1)[0];

describe('LibraryPage', () => {
  it('lists the saved items', async () => {
    listItems.mockResolvedValue(listResponse([makeItem({ title: 'First' }), makeItem({ title: 'Second', sourceType: 'url' })]));
    render(<LibraryPage />);

    const list = await screen.findByRole('list', { name: 'Saved items' });
    expect(within(list).getByText('First')).toBeInTheDocument();
    expect(within(list).getByText('Second')).toBeInTheDocument();
    expect(lastParams()).toEqual({ limit: 10, offset: 0 });
  });

  it('shows an empty state for an empty library', async () => {
    listItems.mockResolvedValue(listResponse([]));
    render(<LibraryPage />);

    expect(await screen.findByText('Your library is empty')).toBeInTheDocument();
  });

  it('searches titles after the user stops typing', async () => {
    listItems.mockResolvedValue(listResponse([makeItem()]));
    const user = userEvent.setup();
    render(<LibraryPage />);
    await screen.findByRole('list', { name: 'Saved items' });

    await user.type(screen.getByLabelText('Search titles'), 'vector');

    await waitFor(() => expect(lastParams()).toEqual({ limit: 10, offset: 0, q: 'vector' }));
    // Not one request per key press.
    expect(listItems.mock.calls.filter(([p]) => p.q).length).toBe(1);
  });

  it('filters by status and type and goes back to the first page', async () => {
    listItems.mockResolvedValue(listResponse([makeItem()], 25));
    const user = userEvent.setup();
    render(<LibraryPage />);
    await screen.findByRole('list', { name: 'Saved items' });
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(lastParams().offset).toBe(10));

    await user.selectOptions(screen.getByLabelText('Filter by status'), 'failed');
    await waitFor(() => expect(lastParams()).toEqual({ limit: 10, offset: 0, status: 'failed' }));

    await user.selectOptions(screen.getByLabelText('Filter by type'), 'url');
    await waitFor(() => expect(lastParams()).toEqual({ limit: 10, offset: 0, status: 'failed', sourceType: 'url' }));
  });

  it('pages through the results', async () => {
    listItems.mockResolvedValue(listResponse([makeItem()], 25));
    const user = userEvent.setup();
    render(<LibraryPage />);

    expect(await screen.findByText('Showing 1–10 of 25')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByText('Showing 11–20 of 25')).toBeInTheDocument();
  });

  it('offers to clear the filters when nothing matches', async () => {
    listItems.mockResolvedValue(listResponse([]));
    const user = userEvent.setup();
    render(<LibraryPage />);
    await screen.findByText('Your library is empty');

    await user.selectOptions(screen.getByLabelText('Filter by status'), 'failed');
    expect(await screen.findByText('Nothing matches')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear search and filters' }));

    expect(await screen.findByText('Your library is empty')).toBeInTheDocument();
    expect(screen.getByLabelText('Filter by status')).toHaveValue('');
  });

  it('asks for confirmation, deletes, and reloads', async () => {
    const [keep, remove] = [makeItem({ title: 'Keep' }), makeItem({ title: 'Remove' })];
    listItems.mockResolvedValueOnce(listResponse([keep, remove])).mockResolvedValue(listResponse([keep]));
    deleteItem.mockResolvedValue();
    const user = userEvent.setup();
    render(<LibraryPage />);
    await screen.findByText('Remove');

    const row = screen.getByText('Remove').closest('li');
    await user.click(within(row).getByRole('button', { name: 'Delete' }));
    expect(deleteItem).not.toHaveBeenCalled();
    await user.click(within(row).getByRole('button', { name: 'Yes, delete' }));

    expect(deleteItem).toHaveBeenCalledWith(remove.id);
    await waitFor(() => expect(screen.queryByText('Remove')).not.toBeInTheDocument());
    expect(screen.getByText('Keep')).toBeInTheDocument();
  });

  it('can cancel a deletion', async () => {
    listItems.mockResolvedValue(listResponse([makeItem({ title: 'Safe' })]));
    const user = userEvent.setup();
    render(<LibraryPage />);
    await screen.findByText('Safe');

    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(deleteItem).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
  });

  it('shows why a deletion failed and keeps the item', async () => {
    listItems.mockResolvedValue(listResponse([makeItem({ title: 'Stays' })]));
    deleteItem.mockRejectedValue(apiError(500, 'INTERNAL_ERROR', 'Something went wrong'));
    const user = userEvent.setup();
    render(<LibraryPage />);
    await screen.findByText('Stays');

    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }));

    expect(await screen.findByText('Could not delete the item')).toBeInTheDocument();
    expect(screen.getByText('Stays')).toBeInTheDocument();
  });

  it('steps back a page when the last item of a page is deleted', async () => {
    const only = makeItem({ title: 'Last one' });
    listItems.mockResolvedValue(listResponse([makeItem()], 11));
    const user = userEvent.setup();
    render(<LibraryPage />);
    await screen.findByRole('list', { name: 'Saved items' });

    listItems.mockResolvedValue(listResponse([only], 11, 10));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('Last one');

    deleteItem.mockResolvedValue();
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }));

    await waitFor(() => expect(lastParams().offset).toBe(0));
  });

  it('shows an error with a way to retry', async () => {
    listItems.mockRejectedValueOnce(networkError()).mockResolvedValue(listResponse([makeItem({ title: 'Back' })]));
    const user = userEvent.setup();
    render(<LibraryPage />);

    expect(await screen.findByText('Could not load your library')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Back')).toBeInTheDocument();
  });
});
