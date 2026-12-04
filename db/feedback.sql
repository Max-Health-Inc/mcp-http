CREATE TABLE IF NOT EXISTS feedback (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  account_id      TEXT NOT NULL,
  member_id       TEXT,
  kind            TEXT NOT NULL CHECK (kind IN ('missing_capability', 'bug', 'wrong_result', 'idea')),
  severity        TEXT CHECK (severity IN ('blocking', 'workaround', 'nice_to_have')),
  request         TEXT NOT NULL,
  attempted       TEXT NOT NULL DEFAULT '',
  missing         TEXT NOT NULL,
  subject         TEXT,
  client_name     TEXT,
  client_version  TEXT,
  server_version  TEXT NOT NULL,
  locale          TEXT,
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'planned', 'done', 'wontfix'))
);
CREATE INDEX IF NOT EXISTS idx_feedback_account ON feedback (account_id, created_at);
CREATE INDEX IF NOT EXISTS idx_feedback_status ON feedback (status, created_at);
