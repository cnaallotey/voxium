-- Checks of what a proposed rule would fail, run on demand from the proposals pages. Each downloads the default branch,
-- so they are capped per person and per repository. Only who ran one, where and when is kept, never what it found.
CREATE TABLE impact_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repo_id INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_impact_runs_repo ON impact_runs(repo_id, created_at);
CREATE INDEX idx_impact_runs_user ON impact_runs(user_id, created_at);
