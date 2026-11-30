-- GitLab projects, checked through a project access token. The token is encrypted; the webhook's secret is kept as a
-- hash, so that a stolen database can neither call GitLab nor fake its events. Results are kept like a GitHub
-- repository's: what a check found, never the code.
CREATE TABLE gitlab_projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  host TEXT NOT NULL,
  project_id INTEGER NOT NULL,
  path TEXT NOT NULL,
  default_branch TEXT NOT NULL,
  token_enc TEXT NOT NULL,
  hook_id INTEGER,
  hook_secret_hash TEXT NOT NULL,
  advisory_enabled INTEGER NOT NULL DEFAULT 0,
  last_snapshot_at TEXT,
  connected_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (host, project_id)
);
CREATE INDEX idx_gitlab_projects_org ON gitlab_projects(org_id);

CREATE TABLE gitlab_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  gl_project_id INTEGER NOT NULL REFERENCES gitlab_projects(id) ON DELETE CASCADE,
  mr_iid INTEGER NOT NULL,
  head_sha TEXT NOT NULL,
  target_branch TEXT NOT NULL,
  state TEXT NOT NULL,
  description TEXT NOT NULL,
  summary_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_gitlab_checks_project ON gitlab_checks(gl_project_id, id);

CREATE TABLE gitlab_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  gl_project_id INTEGER NOT NULL REFERENCES gitlab_projects(id) ON DELETE CASCADE,
  commit_sha TEXT NOT NULL,
  complete INTEGER NOT NULL,
  new_count INTEGER NOT NULL,
  baseline_count INTEGER NOT NULL,
  excepted_count INTEGER NOT NULL,
  warn_count INTEGER NOT NULL,
  snapshot_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_gitlab_snapshots_project ON gitlab_snapshots(gl_project_id, id);

CREATE TABLE gitlab_notes (
  gl_project_id INTEGER NOT NULL REFERENCES gitlab_projects(id) ON DELETE CASCADE,
  mr_iid INTEGER NOT NULL,
  kind TEXT NOT NULL,
  note_id INTEGER NOT NULL,
  PRIMARY KEY (gl_project_id, mr_iid, kind)
);

-- Approvals of a change to the rules, each for the exact commit the merge request had when it was approved.
CREATE TABLE gitlab_approvals (
  gl_project_id INTEGER NOT NULL REFERENCES gitlab_projects(id) ON DELETE CASCADE,
  mr_iid INTEGER NOT NULL,
  head_sha TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  username TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (gl_project_id, mr_iid, head_sha, user_id)
);

CREATE TABLE gitlab_advisory_runs (
  gl_project_id INTEGER NOT NULL REFERENCES gitlab_projects(id) ON DELETE CASCADE,
  head_sha TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (gl_project_id, head_sha)
);
