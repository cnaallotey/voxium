-- AI fix suggestions: for each new blocking violation on a pull request, a model suggests how to fix it, in one comment.
-- Off until a Team Leader turns it on for a repo, because it sends the changed lines of the files that break a rule to
-- the model's provider. What the model says goes to the pull request only, never here, since it can quote code.
ALTER TABLE repos ADD COLUMN ai_fixes_enabled INTEGER NOT NULL DEFAULT 0;

-- One run of an AI feature a commit (fix suggestions), within a cap a day. Counted with the advisory reviews against the
-- AI reviews a plan includes.
CREATE TABLE pr_ai_runs (
  repo_id INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  head_sha TEXT NOT NULL,
  kind TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (repo_id, head_sha, kind)
);
CREATE INDEX idx_pr_ai_runs_created ON pr_ai_runs(repo_id, created_at);

-- AI help someone asked for on a page (a review of a setup draft, a risk review of a change to the rules), for the daily
-- caps of a person and an organization. Only that it happened, never what was sent or said.
CREATE TABLE ai_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_ai_calls_user ON ai_calls(user_id, created_at);
CREATE INDEX idx_ai_calls_org ON ai_calls(org_id, created_at);

-- A risk review of a change to the rules, for the people who approve it: what the model said about rule names, paths
-- and descriptions (never code), for one version of the change. Replaced when it is asked for again, and kept 30 days.
CREATE TABLE ai_notes (
  repo_id INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  version TEXT NOT NULL,
  body_json TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (repo_id, subject)
);
