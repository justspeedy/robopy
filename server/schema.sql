-- Apply with: wrangler d1 execute robopy --file=server/schema.sql
CREATE TABLE IF NOT EXISTS scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nickname TEXT NOT NULL,
  nickname_lower TEXT NOT NULL UNIQUE,
  token_hash TEXT NOT NULL,
  xp INTEGER NOT NULL,
  stage TEXT NOT NULL,
  levels_solved INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  password_hash TEXT,   -- PBKDF2-SHA256, NULL only for old rows made before accounts
  password_salt TEXT,
  password_iter INTEGER, -- PBKDF2 iterations of this row (lets us raise the cost later)
  solved TEXT           -- JSON {levelId: xp}, merged from every device
);

-- Login sessions: a token per device, only its SHA-256 is stored. At most 5 per player.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  score_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_score ON sessions (score_id);
CREATE INDEX IF NOT EXISTS idx_scores_rank ON scores (xp DESC, updated_at ASC);

-- Short-lived counters. key contains only hashes or the lowercase nickname, never a plain IP.
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT NOT NULL,
  window INTEGER NOT NULL,
  count INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  PRIMARY KEY (key, window)
);
CREATE INDEX IF NOT EXISTS idx_rate_expires ON rate_limits (expires);
