CREATE TABLE ai_jobs (
  id uuid PRIMARY KEY,
  board_id uuid NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  requester_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_key uuid NOT NULL,
  selected_ids text[] NOT NULL,
  context jsonb,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  attempt integer NOT NULL DEFAULT 0 CHECK (attempt BETWEEN 0 AND 3),
  lease_id uuid,
  lease_until timestamptz,
  next_run_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  result jsonb,
  error_code text,
  UNIQUE (requester_id, request_key),
  CHECK ((status = 'running') = (lease_id IS NOT NULL AND lease_until IS NOT NULL)),
  CHECK ((status IN ('completed', 'failed')) = (finished_at IS NOT NULL)),
  CHECK ((status IN ('queued', 'running')) = (context IS NOT NULL)),
  CHECK ((status = 'completed') = (result IS NOT NULL)),
  CHECK (status <> 'failed' OR error_code IS NOT NULL)
);
CREATE INDEX ai_jobs_queue_idx ON ai_jobs(next_run_at, id) WHERE status = 'queued';
CREATE INDEX ai_jobs_lease_idx ON ai_jobs(lease_until) WHERE status = 'running';
CREATE INDEX ai_jobs_requester_idx ON ai_jobs(requester_id, created_at DESC);
CREATE INDEX ai_jobs_board_idx ON ai_jobs(board_id, requester_id, created_at DESC);
CREATE INDEX ai_jobs_retention_idx ON ai_jobs(finished_at) WHERE finished_at IS NOT NULL;
