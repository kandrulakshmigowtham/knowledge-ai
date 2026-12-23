-- 003_ingestion_jobs.sql: background processing queue.
-- Each saved item gets a job. A worker claims pending jobs, processes them,
-- and retries failures with a delay until max_attempts is reached.

CREATE TABLE ingestion_jobs (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id      UUID NOT NULL REFERENCES knowledge_items (id) ON DELETE CASCADE,
  status       TEXT NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  attempts     INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts >= 1),
  run_after    TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_at    TIMESTAMPTZ,
  last_error   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Fast lookup of the next job to run.
CREATE INDEX idx_ingestion_jobs_claim
  ON ingestion_jobs (run_after, created_at)
  WHERE status = 'pending';

-- Used to find jobs stuck in 'processing' (for example after a crash).
CREATE INDEX idx_ingestion_jobs_processing
  ON ingestion_jobs (locked_at)
  WHERE status = 'processing';

CREATE INDEX idx_ingestion_jobs_item_id ON ingestion_jobs (item_id);

-- An item can have only one active job at a time.
CREATE UNIQUE INDEX uq_ingestion_jobs_active_item
  ON ingestion_jobs (item_id)
  WHERE status IN ('pending', 'processing');

CREATE TRIGGER trg_ingestion_jobs_updated_at
  BEFORE UPDATE ON ingestion_jobs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Items saved before this migration (Stages 5-6) are waiting for processing: queue them.
INSERT INTO ingestion_jobs (item_id)
SELECT id FROM knowledge_items WHERE status = 'pending';
