import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/services/search.service.js', () => ({ searchKnowledge: vi.fn() }));
vi.mock('../src/services/chat.service.js', () => ({
  chatService: { complete: vi.fn(), model: 'test-model' },
}));

import { searchKnowledge } from '../src/services/search.service.js';
import { chatService } from '../src/services/chat.service.js';
import { answerQuestion } from '../src/services/query.service.js';
import { NOT_ENOUGH_MESSAGE } from '../src/utils/prompt.js';
import { OllamaError } from '../src/clients/ollama.client.js';
import { limits } from '../src/config/limits.js';

const match = (n, extra = {}) => ({
  chunkId: `chunk-${n}`,
  itemId: `item-${n}`,
  title: `Title ${n}`,
  sourceType: n === 2 ? 'url' : 'note',
  sourceUrl: n === 2 ? 'https://example.com/two' : null,
  chunkIndex: n,
  text: `Text of source ${n}.`,
  score: 0.9 - n / 100,
  ...extra,
});

describe('answerQuestion', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    chatService.model = 'test-model';
  });

  it('answers from the sources and marks which ones were cited', async () => {
    searchKnowledge.mockResolvedValue([match(1), match(2), match(3)]);
    chatService.complete.mockResolvedValue('The answer is here [2]. Also this [1].');

    const result = await answerQuestion('What is it?');

    expect(result.answered).toBe(true);
    expect(result.answer).toBe('The answer is here [2]. Also this [1].');
    expect(result.sources.map((s) => [s.number, s.cited])).toEqual([
      [1, true],
      [2, true],
      [3, false],
    ]);
  });

  it('describes each source with what the interface needs to show it', async () => {
    searchKnowledge.mockResolvedValue([match(2)]);
    chatService.complete.mockResolvedValue('Yes [1].');

    const [source] = (await answerQuestion('q')).sources;

    expect(source).toEqual({
      number: 1,
      cited: true,
      itemId: 'item-2',
      title: 'Title 2',
      sourceType: 'url',
      sourceUrl: 'https://example.com/two',
      chunkIndex: 2,
      snippet: 'Text of source 2.',
      score: 0.88,
    });
  });

  it('searches with the default number of chunks, or the one given', async () => {
    searchKnowledge.mockResolvedValue([]);

    await answerQuestion('q');
    await answerQuestion('q', { limit: 3 });

    expect(searchKnowledge.mock.calls[0]).toEqual(['q', { limit: limits.queryContextChunks }]);
    expect(searchKnowledge.mock.calls[1]).toEqual(['q', { limit: 3 }]);
  });

  it('gives the model the sources and the question', async () => {
    searchKnowledge.mockResolvedValue([match(1), match(2)]);
    chatService.complete.mockResolvedValue('Fine [1].');

    await answerQuestion('Why?');

    const [messages] = chatService.complete.mock.calls[0];
    expect(messages[1].content).toContain('[1] "Title 1"\nText of source 1.');
    expect(messages[1].content).toContain('[2] "Title 2"');
    expect(messages[1].content).toContain('Question: Why?');
  });

  it('does not ask the model at all when no source is relevant', async () => {
    searchKnowledge.mockResolvedValue([]);

    const result = await answerQuestion('How do I bake bread?');

    expect(result).toEqual({ answer: NOT_ENOUGH_MESSAGE, answered: false, sources: [] });
    expect(chatService.complete).not.toHaveBeenCalled();
  });

  it('reports not enough information when the model says the sources do not cover it', async () => {
    searchKnowledge.mockResolvedValue([match(1)]);
    chatService.complete.mockResolvedValue('NOT_ENOUGH_INFORMATION');

    const result = await answerQuestion('q');

    expect(result).toEqual({ answer: NOT_ENOUGH_MESSAGE, answered: false, sources: [] });
  });

  it('removes citations of sources that were never given', async () => {
    searchKnowledge.mockResolvedValue([match(1), match(2)]);
    chatService.complete.mockResolvedValue('Real [1]. Invented [8].');

    const result = await answerQuestion('q');

    expect(result.answer).toBe('Real [1]. Invented.');
    expect(result.sources.map((s) => s.cited)).toEqual([true, false]);
  });

  it('returns the answer with no sources marked when the model cited nothing', async () => {
    searchKnowledge.mockResolvedValue([match(1)]);
    chatService.complete.mockResolvedValue('An answer without any markers.');

    const result = await answerQuestion('q');

    expect(result.answered).toBe(true);
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0].cited).toBe(false);
  });

  it('treats an empty reply as not enough information', async () => {
    searchKnowledge.mockResolvedValue([match(1)]);
    chatService.complete.mockResolvedValue('   \n ');

    expect((await answerQuestion('q')).answered).toBe(false);
  });

  it.each([
    ['search', () => searchKnowledge.mockRejectedValue(new OllamaError('OLLAMA_UNAVAILABLE', 'down'))],
    [
      'the chat model',
      () => {
        searchKnowledge.mockResolvedValue([match(1)]);
        chatService.complete.mockRejectedValue(new OllamaError('OLLAMA_TIMEOUT', 'too slow'));
      },
    ],
  ])('lets Ollama errors from %s through', async (_name, arrange) => {
    arrange();

    await expect(answerQuestion('q')).rejects.toBeInstanceOf(OllamaError);
  });
});
