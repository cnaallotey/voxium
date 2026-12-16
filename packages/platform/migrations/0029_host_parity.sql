-- What GitHub repositories have and the other hosts did not.

-- Bitbucket: the main branch analysed after each push, as in snapshots (0008): counts and names, never code. created_at
-- is when the run started, so that a run that finishes late does not pass for newer data.
CREATE TABLE bitbucket_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bb_repo_id INTEGER NOT NULL REFERENCES bitbucket_repos(id) ON DELETE CASCADE,
  commit_sha TEXT NOT NULL,
  complete INTEGER NOT NULL CHECK (complete IN (0, 1)),
  new_count INTEGER NOT NULL DEFAULT 0,
  baseline_count INTEGER NOT NULL DEFAULT 0,
  excepted_count INTEGER NOT NULL DEFAULT 0,
  warn_count INTEGER NOT NULL DEFAULT 0,
  snapshot_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (bb_repo_id, commit_sha)
);
CREATE INDEX idx_bitbucket_snapshots_repo ON bitbucket_snapshots(bb_repo_id, id);

-- The advisory review, off until someone turns it on, with one review a commit and a cap a day, as in 0011.
ALTER TABLE bitbucket_repos ADD COLUMN advisory_enabled INTEGER NOT NULL DEFAULT 0;
CREATE TABLE bitbucket_advisory_runs (
  bb_repo_id INTEGER NOT NULL REFERENCES bitbucket_repos(id) ON DELETE CASCADE,
  head_sha TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (bb_repo_id, head_sha)
);

ALTER TABLE bitbucket_repos ADD COLUMN last_snapshot_at TEXT;
-- Whether the repository's webhook reports pushes. Those created before this do not: Voxium updates them at the next check.
ALTER TABLE bitbucket_repos ADD COLUMN push_hook INTEGER NOT NULL DEFAULT 0;

-- The coding agent that opened each checked merge or pull request, as in 0027. Null for checks stored before this.
ALTER TABLE gitlab_checks ADD COLUMN agent TEXT;
ALTER TABLE gitlab_checks ADD COLUMN agent_signal TEXT;
ALTER TABLE bitbucket_checks ADD COLUMN agent TEXT;
ALTER TABLE bitbucket_checks ADD COLUMN agent_signal TEXT;
