CREATE TABLE board_documents (
  board_id uuid PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,
  snapshot bytea,
  covered_seq bigint NOT NULL DEFAULT 0,
  next_seq bigint NOT NULL DEFAULT 1,
  CHECK (covered_seq < next_seq)
);

CREATE TABLE board_updates (
  board_id uuid NOT NULL REFERENCES board_documents(board_id) ON DELETE CASCADE,
  seq bigint NOT NULL,
  body bytea NOT NULL,
  PRIMARY KEY (board_id, seq)
);
