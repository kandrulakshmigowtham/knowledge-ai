import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/repositories/knowledgeChunks.repository.js', () => ({ searchSimilar: vi.fn() }));
vi.mock('../src/services/embedding.service.js', () => ({ embeddingService: { embedQuery: vi.fn() } }));

import * as chunks from '../src/repositories/knowledgeChunks.repository.js';
import { embeddingService } from '../src/services/embedding.service.js';
import { searchKnowledge } from '../src/services/search.service.js';
import { OllamaError } from '../src/clients/ollama.client.js';
import { env } from '../src/config/env.js';
import { limits } from '../src/config/limits.js';

const row = (n, score) => ({
  chunk_id: `chunk-${n}`,
  item_id: `item-${n}`,
  chunk_index: n,
  chunk_text: `text ${n}`,
  title: `Title ${n}`,
  source_type: n % 2 ? 'url' : 'note',
  source_url: n % 2 ? `https://example.com/${n}` : null,
  score,
});

describe('searchKnowledge', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    embeddingService.embedQuery.mockResolvedValue([0.1, 0.2]);
  });

  it('embeds the question as a query and searches with that vector', async () => {
    chunks.searchSimilar.mockResolvedValue([]);

    await searchKnowledge('what is RAG?', { limit: 3 });

    expect(embeddingService.embedQuery).toHaveBeenCalledWith('what is RAG?');
    expect(chunks.searchSimilar).toHaveBeenCalledWith([0.1, 0.2], 3);
  });

  it('uses the default limit when none is given', async () => {
    chunks.searchSimilar.mockResolvedValue([]);

    await searchKnowledge('q');

    expect(chunks.searchSimilar).toHaveBeenCalledWith([0.1, 0.2], limits.searchDefaultLimit);
  });

  it('returns matches in the shape the API uses, best first', async () => {
    chunks.searchSimilar.mockResolvedValue([row(1, 0.91), row(2, 0.8)]);

    const matches = await searchKnowledge('q', { minScore: 0.5 });

    expect(matches).toEqual([
      {
        chunkId: 'chunk-1',
        itemId: 'item-1',
        title: 'Title 1',
        sourceType: 'url',
        sourceUrl: 'https://example.com/1',
        chunkIndex: 1,
        text: 'text 1',
        score: 0.91,
      },
      expect.objectContaining({ chunkId: 'chunk-2', sourceType: 'note', sourceUrl: null, score: 0.8 }),
    ]);
  });

  it('drops matches below the relevance threshold', async () => {
    chunks.searchSimilar.mockResolvedValue([row(1, 0.7), row(2, 0.5), row(3, 0.49), row(4, 0.2)]);

    const matches = await searchKnowledge('q', { minScore: 0.5 });

    expect(matches.map((m) => m.chunkId)).toEqual(['chunk-1', 'chunk-2']); // 0.5 itself counts
  });

  it('returns nothing when no chunk is relevant', async () => {
    chunks.searchSimilar.mockResolvedValue([row(1, 0.3), row(2, 0.25)]);

    expect(await searchKnowledge('q', { minScore: 0.5 })).toEqual([]);
  });

  it('uses the configured threshold by default', async () => {
    chunks.searchSimilar.mockResolvedValue([row(1, env.SEARCH_MIN_SCORE), row(2, env.SEARCH_MIN_SCORE - 0.01)]);

    const matches = await searchKnowledge('q');

    expect(matches.map((m) => m.chunkId)).toEqual(['chunk-1']);
  });

  it('can include weaker matches, for tuning the threshold', async () => {
    chunks.searchSimilar.mockResolvedValue([row(1, 0.7), row(2, 0.2)]);

    const matches = await searchKnowledge('q', { minScore: 0.5, includeBelowThreshold: true });

    expect(matches.map((m) => m.score)).toEqual([0.7, 0.2]);
  });

  it('rounds scores and keeps them within -1 and 1', async () => {
    chunks.searchSimilar.mockResolvedValue([row(1, 1.0000000002), row(2, 0.123456789), row(3, '0.6543210')]);

    const matches = await searchKnowledge('q', { minScore: 0, includeBelowThreshold: true });

    expect(matches.map((m) => m.score)).toEqual([1, 0.1235, 0.6543]);
  });

  it('lets Ollama problems through so the API can report them', async () => {
    const down = new OllamaError('OLLAMA_UNAVAILABLE', 'not reachable');
    embeddingService.embedQuery.mockRejectedValue(down);

    await expect(searchKnowledge('q')).rejects.toBe(down);
    expect(chunks.searchSimilar).not.toHaveBeenCalled();
  });
});
