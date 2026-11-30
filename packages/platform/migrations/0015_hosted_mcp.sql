-- The hosted MCP server. A token can also let cloud agents read the rules and check changes there, when whoever
-- created it said so; tokens made before keep only reporting. Each download of a branch for it is counted, for an
-- hourly cap a token and a repository: only which token, which repository and when.
ALTER TABLE api_tokens ADD COLUMN mcp INTEGER NOT NULL DEFAULT 0;
CREATE TABLE mcp_loads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_id INTEGER NOT NULL REFERENCES api_tokens(id) ON DELETE CASCADE,
  repo_id INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_mcp_loads_token ON mcp_loads(token_id, created_at);
CREATE INDEX idx_mcp_loads_repo ON mcp_loads(repo_id, created_at);
