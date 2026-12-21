-- 001_init.sql: core schema for KnowledgeAI

CREATE EXTENSION IF NOT EXISTS vector;

-- Keeps updated_at current on every UPDATE.
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- One row per saved note or URL.
CREATE TABLE knowledge_items (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title            TEXT NOT NULL CHECK (char_length(btrim(title)) > 0),
  source_type      TEXT NOT NULL CHECK (source_type IN ('note', 'url')),
  original_content TEXT,
  source_url       TEXT,
  metadata         JSONB NOT NULL DEFAULT '{}'::jsonb,
  status           TEXT NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  error_message    TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT url_items_require_source_url
    CHECK (source_type <> 'url' OR source_url IS NOT NULL),
  CONSTRAINT completed_items_require_content
    CHECK (status <> 'completed' OR original_content IS NOT NULL)
);

CREATE INDEX idx_knowledge_items_created_at ON knowledge_items (created_at DESC);
CREATE INDEX idx_knowledge_items_status ON knowledge_items (status);

CREATE TRIGGER trg_knowledge_items_updated_at
  BEFORE UPDATE ON knowledge_items
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Chunks of an item, each with its embedding. Deleting an item deletes its chunks.
-- 768 dimensions matches nomic-embed-text (to be re-verified when Ollama is set up).
CREATE TABLE knowledge_chunks (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id     UUID NOT NULL REFERENCES knowledge_items (id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL CHECK (chunk_index >= 0),
  chunk_text  TEXT NOT NULL,
  embedding   vector(768) NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (item_id, chunk_index)
);

-- Approximate nearest-neighbour index for cosine distance (the <=> operator).
CREATE INDEX idx_knowledge_chunks_embedding
  ON knowledge_chunks USING hnsw (embedding vector_cosine_ops);
