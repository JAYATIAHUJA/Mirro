CREATE TABLE discussion_threads (
  board_id uuid NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  object_id text NOT NULL CHECK (object_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  author_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  resolved_at timestamptz,
  resolved_by uuid REFERENCES users(id),
  CHECK ((resolved_at IS NULL) = (resolved_by IS NULL)),
  PRIMARY KEY (board_id, id),
  UNIQUE (board_id, seq)
);

CREATE TABLE discussion_messages (
  board_id uuid NOT NULL,
  id uuid NOT NULL,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  thread_id uuid NOT NULL,
  author_id uuid NOT NULL REFERENCES users(id),
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (board_id, id),
  FOREIGN KEY (board_id, thread_id) REFERENCES discussion_threads(board_id, id) ON DELETE CASCADE
);
CREATE INDEX discussion_messages_thread_idx ON discussion_messages(board_id, thread_id, seq);

CREATE TABLE discussion_mentions (
  board_id uuid NOT NULL,
  message_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (board_id, message_id, user_id),
  FOREIGN KEY (board_id, message_id) REFERENCES discussion_messages(board_id, id) ON DELETE CASCADE
);

CREATE TABLE discussion_notifications (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  board_id uuid NOT NULL,
  message_id uuid NOT NULL,
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  kind text NOT NULL CHECK (kind IN ('mention', 'reply')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  read_at timestamptz,
  PRIMARY KEY (user_id, board_id, message_id),
  FOREIGN KEY (board_id, message_id) REFERENCES discussion_messages(board_id, id) ON DELETE CASCADE
);
CREATE INDEX discussion_notifications_inbox_idx ON discussion_notifications(user_id, seq DESC);
CREATE INDEX discussion_notifications_unread_idx ON discussion_notifications(user_id, board_id) WHERE read_at IS NULL;
