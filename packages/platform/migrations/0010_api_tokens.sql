-- Tokens for machines: CI and coding agents report to Voxium with one, as a bearer token. A token belongs to one repo,
-- can only do what its scope says, and runs out. Only its SHA-256 hash is kept; the token itself is shown once. A token
-- is never a way to approve anything: approvals need a signed in browser session.
CREATE TABLE api_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repo_id INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  -- The first characters, to tell tokens apart on the page.
  prefix TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('report')),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE INDEX idx_api_tokens_repo ON api_tokens(repo_id, id);

-- What coding agents did through the Voxium MCP server, one row a session, as `voxium report` sends it: how often each
-- tool was called, never which files or what code. checked says whether the agent looked at the rules at all.
CREATE TABLE agent_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repo_id INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  token_id INTEGER REFERENCES api_tokens(id) ON DELETE SET NULL,
  session_key TEXT NOT NULL,
  branch TEXT,
  commit_sha TEXT,
  started_at TEXT NOT NULL,
  calls_json TEXT NOT NULL,
  checked INTEGER NOT NULL CHECK (checked IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (repo_id, session_key)
);
CREATE INDEX idx_agent_sessions_repo ON agent_sessions(repo_id, branch, id);
