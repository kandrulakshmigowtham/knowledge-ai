-- 002_unique_source_url.sql: a URL can only be saved once.
-- Partial index: notes have no source_url, so they are not affected.
CREATE UNIQUE INDEX idx_knowledge_items_source_url
  ON knowledge_items (source_url)
  WHERE source_url IS NOT NULL;
