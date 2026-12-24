import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AddKnowledgePage from './AddKnowledgePage.jsx';
import { saveNote, saveUrl } from '../services/api.js';
import { apiError, networkError } from '../test/fixtures.js';

vi.mock('../services/api.js');

const ID = '11111111-1111-4111-8111-111111111111';

beforeEach(() => vi.resetAllMocks());

describe('AddKnowledgePage: notes', () => {
  it('saves a note and clears the form', async () => {
    saveNote.mockResolvedValue({ id: ID, title: 'My note' });
    const user = userEvent.setup();
    render(<AddKnowledgePage />);

    await user.type(screen.getByLabelText(/title/i), '  My note ');
    await user.type(screen.getByLabelText('Note'), 'Some text');
    await user.click(screen.getByRole('button', { name: 'Save note' }));

    expect(saveNote).toHaveBeenCalledWith({ title: 'My note', content: 'Some text' });
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /view it in the library/i })).toHaveAttribute('href', `#/library/${ID}`);
    expect(screen.getByLabelText('Note')).toHaveValue('');
  });

  it('does not send an empty note', async () => {
    const user = userEvent.setup();
    render(<AddKnowledgePage />);

    await user.type(screen.getByLabelText('Note'), '   ');
    await user.click(screen.getByRole('button', { name: 'Save note' }));

    expect(screen.getByText('Write something to save.')).toBeInTheDocument();
    expect(saveNote).not.toHaveBeenCalled();
  });

  it('does not send a note over the size limit', async () => {
    const user = userEvent.setup();
    render(<AddKnowledgePage />);

    await user.click(screen.getByLabelText('Note'));
    await user.paste('a'.repeat(50001));
    await user.click(screen.getByRole('button', { name: 'Save note' }));

    expect(screen.getByText(/note is too long/i)).toBeInTheDocument();
    expect(saveNote).not.toHaveBeenCalled();
  });

  it('shows the error from the server and keeps what was typed', async () => {
    saveNote.mockRejectedValue(apiError(400, 'VALIDATION_ERROR', 'Invalid request'));
    const user = userEvent.setup();
    render(<AddKnowledgePage />);

    await user.type(screen.getByLabelText('Note'), 'Keep me');
    await user.click(screen.getByRole('button', { name: 'Save note' }));

    expect(await screen.findByText('Could not save')).toBeInTheDocument();
    expect(screen.getByText('Invalid request')).toBeInTheDocument();
    expect(screen.getByLabelText('Note')).toHaveValue('Keep me');
  });

  it('explains that the backend cannot be reached', async () => {
    saveNote.mockRejectedValue(networkError());
    const user = userEvent.setup();
    render(<AddKnowledgePage />);

    await user.type(screen.getByLabelText('Note'), 'text');
    await user.click(screen.getByRole('button', { name: 'Save note' }));

    expect(await screen.findByText(/cannot reach the backend/i)).toBeInTheDocument();
  });

  it('disables the button while saving', async () => {
    let finish;
    saveNote.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const user = userEvent.setup();
    render(<AddKnowledgePage />);

    await user.type(screen.getByLabelText('Note'), 'text');
    await user.click(screen.getByRole('button', { name: 'Save note' }));

    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    finish({ id: ID, title: 't' });
    await screen.findByText('Saved');
  });
});

describe('AddKnowledgePage: web pages', () => {
  async function openUrlTab(user) {
    await user.click(screen.getByRole('tab', { name: 'Web page' }));
  }

  it('saves a web page', async () => {
    saveUrl.mockResolvedValue({ id: ID, title: 'Example' });
    const user = userEvent.setup();
    render(<AddKnowledgePage />);
    await openUrlTab(user);

    await user.type(screen.getByLabelText('Web page address'), ' https://example.com/a ');
    await user.click(screen.getByRole('button', { name: 'Save web page' }));

    expect(saveUrl).toHaveBeenCalledWith({ url: 'https://example.com/a', title: '' });
    expect(await screen.findByText('Saved')).toBeInTheDocument();
  });

  it.each([
    ['', 'Enter the address of a web page.'],
    ['example.com', 'The address must start with http:// or https://'],
    ['javascript:alert(1)', 'The address must start with http:// or https://'],
    ['ftp://example.com/file', 'The address must start with http:// or https://'],
  ])('rejects %j before sending anything', async (value, message) => {
    const user = userEvent.setup();
    render(<AddKnowledgePage />);
    await openUrlTab(user);

    if (value) await user.type(screen.getByLabelText('Web page address'), value);
    await user.click(screen.getByRole('button', { name: 'Save web page' }));

    expect(screen.getByText(message)).toBeInTheDocument();
    expect(saveUrl).not.toHaveBeenCalled();
  });

  it('links to the existing item when the page was already saved', async () => {
    saveUrl.mockRejectedValue(apiError(409, 'DUPLICATE_URL', 'Already saved', { existingItemId: ID }));
    const user = userEvent.setup();
    render(<AddKnowledgePage />);
    await openUrlTab(user);

    await user.type(screen.getByLabelText('Web page address'), 'https://example.com');
    await user.click(screen.getByRole('button', { name: 'Save web page' }));

    expect(await screen.findByText('Already saved')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open it' })).toHaveAttribute('href', `#/library/${ID}`);
  });

  it('shows the reason when the page cannot be fetched', async () => {
    saveUrl.mockRejectedValue(apiError(422, 'URL_NOT_ALLOWED', 'That address is not allowed'));
    const user = userEvent.setup();
    render(<AddKnowledgePage />);
    await openUrlTab(user);

    await user.type(screen.getByLabelText('Web page address'), 'http://10.0.0.1');
    await user.click(screen.getByRole('button', { name: 'Save web page' }));

    expect(await screen.findByText('That address is not allowed')).toBeInTheDocument();
  });

  it('clears an old result when switching tabs', async () => {
    saveNote.mockResolvedValue({ id: ID, title: 'n' });
    const user = userEvent.setup();
    render(<AddKnowledgePage />);
    await user.type(screen.getByLabelText('Note'), 'x');
    await user.click(screen.getByRole('button', { name: 'Save note' }));
    await screen.findByText('Saved');

    await openUrlTab(user);

    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
  });
});
