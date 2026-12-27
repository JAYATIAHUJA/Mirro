CREATE TABLE board_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id uuid NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 120),
  kind text NOT NULL CHECK (kind IN ('automatic', 'manual', 'before_restore')),
  snapshot bytea NOT NULL
);
CREATE INDEX board_versions_listing ON board_versions (board_id, kind, created_at DESC, id DESC);
