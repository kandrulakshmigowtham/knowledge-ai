import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ItemDetailPage from './ItemDetailPage.jsx';
import { deleteItem, getItem, retryItem } from '../services/api.js';
import { apiError, makeDetail, networkError } from '../test/fixtures.js';

vi.mock('../services/api.js');

beforeEach(() => vi.resetAllMocks());

describe('ItemDetailPage', () => {
  it('shows the details and the saved text', async () => {
    const item = makeDetail({ title: 'My note', originalContent: 'Line one\nLine two', chunkCount: 3 });
    getItem.mockResolvedValue(item);
    render(<ItemDetailPage id={item.id} />);

    expect(await screen.findByRole('heading', { name: 'My note' })).toBeInTheDocument();
    expect(screen.getByText(/Line one/)).toBeInTheDocument();
    expect(screen.getByText('Ready')).toBeInTheDocument();
    expect(screen.getByText('Searchable chunks').nextSibling).toHaveTextContent('3');
    expect(getItem).toHaveBeenCalledWith(item.id);
  });

  it('shows the text as text, never as markup', async () => {
    const item = makeDetail({ originalContent: '<img src=x onerror="alert(1)"><b>bold</b>' });
    getItem.mockResolvedValue(item);
    const { container } = render(<ItemDetailPage id={item.id} />);

    await screen.findByText(/onerror/);

    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('pre b')).toBeNull();
  });

  it('links to the source page only for http and https', async () => {
    const safe = makeDetail({ sourceType: 'url', sourceUrl: 'https://example.com/a' });
    getItem.mockResolvedValue(safe);
    const { unmount } = render(<ItemDetailPage id={safe.id} />);

    const link = await screen.findByRole('link', { name: 'https://example.com/a' });
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    unmount();

    const unsafe = makeDetail({ sourceType: 'url', sourceUrl: 'javascript:alert(1)' });
    getItem.mockResolvedValue(unsafe);
    render(<ItemDetailPage id={unsafe.id} />);

    await screen.findByText('javascript:alert(1)');
    expect(screen.queryByRole('link', { name: 'javascript:alert(1)' })).not.toBeInTheDocument();
  });

  it('says when the item does not exist', async () => {
    getItem.mockRejectedValue(apiError(404, 'NOT_FOUND', 'Item not found'));
    render(<ItemDetailPage id="22222222-2222-4222-8222-222222222222" />);

    expect(await screen.findByText('Item not found')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the library' })).toHaveAttribute('href', '#/library');
  });

  it('says when the backend cannot be reached', async () => {
    getItem.mockRejectedValue(networkError());
    render(<ItemDetailPage id="22222222-2222-4222-8222-222222222222" />);

    expect(await screen.findByText('Could not load this item')).toBeInTheDocument();
  });

  it('shows the reason for a failure and retries', async () => {
    const failed = makeDetail({ status: 'failed', errorMessage: 'The page returned an error (404)' });
    getItem.mockResolvedValueOnce(failed).mockResolvedValue({ ...failed, status: 'pending', errorMessage: null });
    retryItem.mockResolvedValue({});
    const user = userEvent.setup();
    render(<ItemDetailPage id={failed.id} />);

    expect(await screen.findByText('The page returned an error (404)')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry processing' }));

    expect(retryItem).toHaveBeenCalledWith(failed.id);
    expect(await screen.findByText('Still being processed')).toBeInTheDocument();
  });

  it('shows why a retry did not work', async () => {
    const failed = makeDetail({ status: 'failed' });
    getItem.mockResolvedValue(failed);
    retryItem.mockRejectedValue(apiError(409, 'CONFLICT', 'Only failed items can be retried'));
    const user = userEvent.setup();
    render(<ItemDetailPage id={failed.id} />);

    await user.click(await screen.findByRole('button', { name: 'Retry processing' }));

    expect(await screen.findByText('Only failed items can be retried')).toBeInTheDocument();
  });

  it('deletes after confirmation and returns to the library', async () => {
    const item = makeDetail();
    getItem.mockResolvedValue(item);
    deleteItem.mockResolvedValue();
    const user = userEvent.setup();
    render(<ItemDetailPage id={item.id} />);

    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(deleteItem).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }));

    await waitFor(() => expect(deleteItem).toHaveBeenCalledWith(item.id));
    await waitFor(() => expect(window.location.hash).toBe('#/library'));
  });

  it('stays on the page and explains when deleting fails', async () => {
    const item = makeDetail();
    getItem.mockResolvedValue(item);
    deleteItem.mockRejectedValue(apiError(500, 'INTERNAL_ERROR', 'Something went wrong'));
    const user = userEvent.setup();
    render(<ItemDetailPage id={item.id} />);

    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }));

    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
    expect(window.location.hash).not.toBe('#/library');
  });

  it('refreshes by itself until processing is finished', async () => {
    const id = '33333333-3333-4333-8333-333333333333';
    getItem
      .mockResolvedValueOnce(makeDetail({ id, status: 'processing' }))
      .mockResolvedValue(makeDetail({ id, status: 'completed' }));
    render(<ItemDetailPage id={id} />);

    expect(await screen.findByText('Still being processed')).toBeInTheDocument();

    await waitFor(() => expect(screen.queryByText('Still being processed')).not.toBeInTheDocument(), { timeout: 5000 });
    expect(screen.getByText('Ready')).toBeInTheDocument();
  }, 8000);
});
