-- 004: chunks are saved before their embeddings exist.
--
-- Stage 8 splits an item into chunks and stores them; Stage 10 then creates an embedding
-- for each chunk. Until that happens, a chunk has no embedding, so the column must allow NULL.
-- Searches must therefore only look at chunks where embedding IS NOT NULL.
ALTER TABLE knowledge_chunks ALTER COLUMN embedding DROP NOT NULL;

-- Lets Stage 10 find chunks that still need an embedding without scanning the whole table.
CREATE INDEX idx_knowledge_chunks_unembedded
  ON knowledge_chunks (item_id)
  WHERE embedding IS NULL;
