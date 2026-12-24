CREATE TABLE board_shares (
  id uuid PRIMARY KEY,
  board_id uuid NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  token_digest bytea NOT NULL UNIQUE CHECK (octet_length(token_digest) = 32),
  kind text NOT NULL CHECK (kind IN ('invitation', 'link')),
  role text NOT NULL CHECK (role IN ('editor', 'commenter', 'viewer')),
  recipient_id uuid REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  used_at timestamptz,
  CHECK ((kind = 'invitation') = (recipient_id IS NOT NULL)),
  CHECK (kind = 'invitation' OR used_at IS NULL),
  CHECK (expires_at > created_at)
);
CREATE INDEX board_shares_board_idx ON board_shares(board_id, created_at DESC, id);
