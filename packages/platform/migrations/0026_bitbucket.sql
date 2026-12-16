-- Bitbucket Cloud repositories, checked through a repository (or workspace) access token. The token and the webhook's
-- secret are encrypted: Bitbucket signs each delivery with an HMAC of the secret, so Voxium needs the secret itself to
-- verify one, not a hash. Results are kept like a GitHub repository's: what a check found, never the code.
CREATE TABLE bitbucket_repos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  workspace TEXT NOT NULL,
  repo_uuid TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  default_branch TEXT NOT NULL,
  is_private INTEGER NOT NULL DEFAULT 1,
  token_enc TEXT NOT NULL,
  hook_uuid TEXT,
  hook_secret_enc TEXT NOT NULL,
  connected_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_bitbucket_repos_org ON bitbucket_repos(org_id);

CREATE TABLE bitbucket_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bb_repo_id INTEGER NOT NULL REFERENCES bitbucket_repos(id) ON DELETE CASCADE,
  pr_id INTEGER NOT NULL,
  head_sha TEXT NOT NULL,
  target_branch TEXT NOT NULL,
  state TEXT NOT NULL,
  description TEXT NOT NULL,
  summary_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_bitbucket_checks_repo ON bitbucket_checks(bb_repo_id, id);

-- The one summary comment of a pull request, edited by each later check.
CREATE TABLE bitbucket_comments (
  bb_repo_id INTEGER NOT NULL REFERENCES bitbucket_repos(id) ON DELETE CASCADE,
  pr_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  comment_id INTEGER NOT NULL,
  PRIMARY KEY (bb_repo_id, pr_id, kind)
);

-- Approvals of a change to the rules, each for the commit the pull request had when it was approved. Bitbucket's
-- webhook names that commit by a short hash.
CREATE TABLE bitbucket_approvals (
  bb_repo_id INTEGER NOT NULL REFERENCES bitbucket_repos(id) ON DELETE CASCADE,
  pr_id INTEGER NOT NULL,
  head_sha TEXT NOT NULL,
  user_uuid TEXT NOT NULL,
  username TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (bb_repo_id, pr_id, head_sha, user_uuid)
);
