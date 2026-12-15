-- The architecture health score (src/lib/health.ts). score is what the formula gave when the snapshot was taken, and
-- score_version which formula: neither is ever worked out again, so a later formula does not rewrite the history. Both
-- are null for a snapshot from before this, and when there was not enough to give a number.
ALTER TABLE snapshots ADD COLUMN score INTEGER;
ALTER TABLE snapshots ADD COLUMN score_version INTEGER;
-- How many files could not be read or parsed. Null when that is not known: from before this, or when not every file
-- could be listed or the baseline could not be read.
ALTER TABLE snapshots ADD COLUMN unchecked_count INTEGER;
-- New and known issues compared with about four weeks before: above 0 when there are more. Null without a check from then.
ALTER TABLE snapshots ADD COLUMN rise_count INTEGER;

-- Set when a snapshot run starts and cleared when it ends, so that one that ended in an error, or was cut off, shows.
ALTER TABLE snapshot_runs ADD COLUMN unfinished_since TEXT;

-- The newest snapshot of each repository, and the one that stood a week ago, without reading the others.
CREATE INDEX idx_snapshots_repo_time ON snapshots(repo_id, created_at);

-- README badges with a repository's score. A row is a badge that is on: turning it off deletes the row, and turning it
-- on again makes a new address. The token is the address itself, 192 random bits, kept readable because the settings
-- page shows it and it gives nothing but the score. org_id is the organization whose Owner or Team Leader turned it on:
-- a repository that moved to another one has no badge until someone there turns it on.
CREATE TABLE score_badges (
  repo_id INTEGER PRIMARY KEY REFERENCES repos(id) ON DELETE CASCADE,
  org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
