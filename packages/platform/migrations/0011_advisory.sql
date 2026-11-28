-- Advisory rules: rules in words that a model reviews on pull requests, reported as the voxium/advisory status. Off
-- until a Team Leader turns it on for a repo, because the review sends the pull request's diff to the model's provider.
-- What the model says is posted to the pull request only, never stored here, since it can quote code.
ALTER TABLE repos ADD COLUMN advisory_enabled INTEGER NOT NULL DEFAULT 0;

-- One review a commit, and a cap a day, so that pushes cannot run up the bill.
CREATE TABLE advisory_runs (
  repo_id INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  head_sha TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (repo_id, head_sha)
);
