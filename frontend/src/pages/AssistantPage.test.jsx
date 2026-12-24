import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AssistantPage from './AssistantPage.jsx';
import { askQuestion } from '../services/api.js';
import { apiError, networkError } from '../test/fixtures.js';

vi.mock('../services/api.js');

const ITEM_ID = '11111111-1111-4111-8111-111111111111';

function source(overrides = {}) {
  return {
    number: 1,
    cited: true,
    itemId: ITEM_ID,
    title: 'pgvector note',
    sourceType: 'note',
    sourceUrl: null,
    chunkIndex: 0,
    snippet: 'pgvector adds vector search to PostgreSQL.',
    score: 0.812,
    ...overrides,
  };
}

const answerBody = (overrides = {}) => ({
  data: { answer: 'It adds vector search to PostgreSQL [1].', answered: true, sources: [source()], ...overrides },
  meta: { question: 'q', model: 'llama3.2:3b', minScore: 0.6 },
});

async function ask(user, text = 'What is pgvector used for?') {
  await user.type(screen.getByLabelText('Your question'), text);
  await user.click(screen.getByRole('button', { name: 'Ask' }));
}

beforeEach(() => vi.resetAllMocks());
afterEach(() => vi.useRealTimers());

describe('AssistantPage', () => {
  it('sends the trimmed question and shows the answer with its source', async () => {
    askQuestion.mockResolvedValue(answerBody());
    const user = userEvent.setup();
    render(<AssistantPage />);

    await user.type(screen.getByLabelText('Your question'), '  What is pgvector used for?  ');
    await user.click(screen.getByRole('button', { name: 'Ask' }));

    expect(askQuestion).toHaveBeenCalledWith('What is pgvector used for?', expect.objectContaining({ signal: expect.any(AbortSignal) }));
    const answer = await screen.findByRole('region', { name: 'Answer' });
    expect(within(answer).getByText(/It adds vector search to PostgreSQL/)).toBeInTheDocument();
    expect(within(answer).getByText('Answered by llama3.2:3b, running on this computer.')).toBeInTheDocument();

    const card = within(answer).getByRole('listitem', { name: 'Source 1' });
    expect(within(card).getByRole('link', { name: 'pgvector note' })).toHaveAttribute('href', `#/library/${ITEM_ID}`);
    expect(within(card).getByText('pgvector adds vector search to PostgreSQL.')).toBeInTheDocument();
    expect(within(card).getByText('Part 1 · 81% match')).toBeInTheDocument();
  });

  it('puts the sources the answer used before the ones that were only retrieved', async () => {
    askQuestion.mockResolvedValue(
      answerBody({
        sources: [
          source({ number: 1, cited: false, title: 'Unused' }),
          source({ number: 2, cited: true, title: 'Used' }),
        ],
      })
    );
    const user = userEvent.setup();
    render(<AssistantPage />);
    await ask(user);

    await screen.findByText('Sources used');
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(['Sources used', 'Also retrieved']);

    const used = screen.getByRole('listitem', { name: 'Source 2' });
    const unused = screen.getByRole('listitem', { name: 'Source 1' });
    expect(used.compareDocumentPosition(unused) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(unused).getByText('Retrieved, not cited')).toBeInTheDocument();
  });

  it('shows the not-enough-information message instead of an answer', async () => {
    askQuestion.mockResolvedValue(
      answerBody({ answer: 'I could not find this in your saved knowledge.', answered: false, sources: [] })
    );
    const user = userEvent.setup();
    render(<AssistantPage />);
    await ask(user, 'How do I bake bread?');

    expect(await screen.findByText('Not enough information')).toBeInTheDocument();
    expect(screen.getByText('I could not find this in your saved knowledge.')).toBeInTheDocument();
    expect(screen.queryByText('Sources used')).not.toBeInTheDocument();
    expect(screen.queryByText(/Answered by/)).not.toBeInTheDocument();
  });

  it('shows the answer as text, never as markup', async () => {
    askQuestion.mockResolvedValue(
      answerBody({
        answer: '<img src=x onerror="alert(1)"> hello [1]',
        sources: [source({ snippet: '<script>alert(1)</script>' })],
      })
    );
    const user = userEvent.setup();
    const { container } = render(<AssistantPage />);
    await ask(user);

    await screen.findByText(/onerror/);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
  });

  it('links to the web page a source came from only for http and https', async () => {
    askQuestion.mockResolvedValue(
      answerBody({
        sources: [
          source({ number: 1, sourceType: 'url', sourceUrl: 'https://example.com/page' }),
          source({ number: 2, sourceType: 'url', sourceUrl: 'javascript:alert(1)' }),
        ],
      })
    );
    const user = userEvent.setup();
    render(<AssistantPage />);
    await ask(user);

    const link = await screen.findByRole('link', { name: 'https://example.com/page' });
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link).toHaveAttribute('target', '_blank');
    expect(screen.queryByText('javascript:alert(1)')).not.toBeInTheDocument();
  });

  it.each([
    ['', 'Type a question first.'],
    ['    ', 'Type a question first.'],
  ])('does not send %j', async (text, message) => {
    const user = userEvent.setup();
    render(<AssistantPage />);

    if (text) await user.type(screen.getByLabelText('Your question'), text);
    await user.click(screen.getByRole('button', { name: 'Ask' }));

    expect(screen.getByText(message)).toBeInTheDocument();
    expect(askQuestion).not.toHaveBeenCalled();
  });

  it('does not send a question over the limit', async () => {
    const user = userEvent.setup();
    render(<AssistantPage />);

    await user.click(screen.getByLabelText('Your question'));
    await user.paste('a'.repeat(1001));
    await user.click(screen.getByRole('button', { name: 'Ask' }));

    expect(screen.getByText(/question is too long/i)).toBeInTheDocument();
    expect(askQuestion).not.toHaveBeenCalled();
  });

  it('asks with Ctrl+Enter', async () => {
    askQuestion.mockResolvedValue(answerBody());
    const user = userEvent.setup();
    render(<AssistantPage />);

    await user.type(screen.getByLabelText('Your question'), 'Hello?{Control>}{Enter}{/Control}');

    await waitFor(() => expect(askQuestion).toHaveBeenCalledTimes(1));
  });

  it('a plain Enter adds a new line instead of sending', async () => {
    const user = userEvent.setup();
    render(<AssistantPage />);

    await user.type(screen.getByLabelText('Your question'), 'line one{Enter}line two');

    expect(askQuestion).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Your question')).toHaveValue('line one\nline two');
  });

  it('shows a waiting message with a running clock, and blocks a second question', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    askQuestion.mockReturnValue(new Promise(() => {}));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<AssistantPage />);
    await ask(user);

    expect(screen.getByRole('status')).toHaveTextContent('Searching your knowledge and writing an answer… 0s');
    expect(screen.getByRole('button', { name: 'Thinking…' })).toBeDisabled();
    expect(screen.getByLabelText('Your question')).toBeDisabled();

    await act(() => vi.advanceTimersByTimeAsync(3000));

    expect(screen.getByRole('status')).toHaveTextContent('… 3s');
    expect(askQuestion).toHaveBeenCalledTimes(1);
  });

  it('cancels a running question and lets the user ask again', async () => {
    let signal;
    askQuestion.mockImplementation((_question, options) => {
      signal = options.signal;
      return new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject({ code: 'ERR_CANCELED' }));
      });
    });
    const user = userEvent.setup();
    render(<AssistantPage />);
    await ask(user);

    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(signal.aborted).toBe(true);
    expect(screen.getByRole('button', { name: 'Ask' })).toBeEnabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('ignores the answer of a cancelled question', async () => {
    let finish;
    askQuestion.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const user = userEvent.setup();
    render(<AssistantPage />);
    await ask(user, 'old question');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await act(async () => finish(answerBody({ answer: 'stale answer' })));

    expect(screen.queryByText('stale answer')).not.toBeInTheDocument();
  });

  it('cancels the request when the user leaves the screen', async () => {
    let signal;
    askQuestion.mockImplementation((_q, options) => {
      signal = options.signal;
      return new Promise(() => {});
    });
    const user = userEvent.setup();
    const { unmount } = render(<AssistantPage />);
    await ask(user);

    unmount();

    expect(signal.aborted).toBe(true);
  });

  it.each([
    ['Ollama is not running', apiError(503, 'OLLAMA_UNAVAILABLE', 'The local AI (Ollama) is not running. Start it and try again.')],
    ['a model is missing', apiError(503, 'OLLAMA_MODEL_MISSING', 'The model is not installed. Run: ollama pull llama3.2:3b')],
    ['it took too long', apiError(503, 'OLLAMA_TIMEOUT', 'The local AI took too long to answer.')],
    ['the backend is stopped', networkError()],
  ])('explains the problem when %s', async (_name, failure) => {
    askQuestion.mockRejectedValue(failure);
    const user = userEvent.setup();
    render(<AssistantPage />);
    await ask(user);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not get an answer');
    expect(alert.textContent.length).toBeGreaterThan('Could not get an answer'.length + 10);
    expect(screen.getByLabelText('Your question')).toHaveValue('What is pgvector used for?');
  });

  it('can try again after an error', async () => {
    askQuestion.mockRejectedValueOnce(networkError()).mockResolvedValueOnce(answerBody());
    const user = userEvent.setup();
    render(<AssistantPage />);
    await ask(user);

    await user.click(await screen.findByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('region', { name: 'Answer' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(askQuestion).toHaveBeenCalledTimes(2);
  });

  it('keeps the question and answer when the user opens a source and comes back', async () => {
    askQuestion.mockResolvedValue(answerBody());
    const user = userEvent.setup();
    const first = render(<AssistantPage />);
    await ask(user);
    await screen.findByRole('region', { name: 'Answer' });

    first.unmount(); // what happens when the user opens a source
    render(<AssistantPage />); // and presses Back

    expect(screen.getByLabelText('Your question')).toHaveValue('What is pgvector used for?');
    expect(screen.getByText(/It adds vector search to PostgreSQL/)).toBeInTheDocument();
    expect(screen.getByRole('listitem', { name: 'Source 1' })).toBeInTheDocument();
    expect(askQuestion).toHaveBeenCalledTimes(1);
  });

  it('forgets everything when Clear is pressed, also after coming back', async () => {
    askQuestion.mockResolvedValue(answerBody());
    const user = userEvent.setup();
    const first = render(<AssistantPage />);
    await ask(user);
    await screen.findByRole('region', { name: 'Answer' });

    await user.click(screen.getByRole('button', { name: 'Clear' }));

    expect(screen.getByLabelText('Your question')).toHaveValue('');
    expect(screen.queryByRole('region', { name: 'Answer' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clear' })).not.toBeInTheDocument();
    first.unmount();
    render(<AssistantPage />);
    expect(screen.getByLabelText('Your question')).toHaveValue('');
    expect(screen.queryByRole('region', { name: 'Answer' })).not.toBeInTheDocument();
  });

  it.each([
    ['not JSON', 'oops {'],
    ['the wrong shape', JSON.stringify({ question: 5, result: 'x' })],
    ['an answer without sources', JSON.stringify({ question: 'q', result: { question: 'q', data: { answer: 'a', answered: true } } })],
  ])('starts empty when the saved data is %s', (_name, stored) => {
    sessionStorage.setItem('knowledgeai.assistant', stored);

    render(<AssistantPage />);

    expect(screen.getByLabelText('Your question')).toHaveValue('');
    expect(screen.queryByRole('region', { name: 'Answer' })).not.toBeInTheDocument();
  });

  it('still works when the browser refuses to store anything', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    askQuestion.mockResolvedValue(answerBody());
    const user = userEvent.setup();
    render(<AssistantPage />);
    await ask(user);

    expect(await screen.findByRole('region', { name: 'Answer' })).toBeInTheDocument();
    vi.restoreAllMocks();
  });

  it('replaces the old answer when a new question is asked', async () => {
    askQuestion
      .mockResolvedValueOnce(answerBody({ answer: 'First answer [1].' }))
      .mockResolvedValueOnce(answerBody({ answer: 'Second answer [1].' }));
    const user = userEvent.setup();
    render(<AssistantPage />);
    await ask(user, 'one');
    await screen.findByText(/First answer/);

    await user.clear(screen.getByLabelText('Your question'));
    await user.type(screen.getByLabelText('Your question'), 'two');
    await user.click(screen.getByRole('button', { name: 'Ask' }));

    expect(await screen.findByText(/Second answer/)).toBeInTheDocument();
    expect(screen.queryByText(/First answer/)).not.toBeInTheDocument();
  });
});
