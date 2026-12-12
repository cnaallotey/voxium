-- Tickets in Jira Cloud or Linear for architecture work: known issues (the baseline's debt, by rule and module) and
-- approved proposals. An organization connects each tracker once, with a credential kept encrypted; each repository
-- chooses where its tickets go. ticket_links holds the tracker's id of every ticket Voxium made, one per repository and
-- subject, so the same debt or proposal never gets a second ticket, and so its status can follow the code.
CREATE TABLE ticket_trackers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('jira', 'linear')),
  -- Jira: the site, such as https://acme.atlassian.net. Linear: its workspace's address, for links.
  site TEXT NOT NULL,
  -- Jira: the email address the API token belongs to. Linear: null.
  account TEXT,
  -- Who the tracker says the credential is, for the settings page.
  display_name TEXT NOT NULL,
  token_enc TEXT NOT NULL,
  token_hint TEXT NOT NULL,
  connected_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (org_id, kind)
);

-- Where a repository's tickets go: a Jira project (its key, and the issue type) or a Linear team (its id), and whether
-- Voxium makes tickets on its own. auto_since is when automatic proposal tickets were turned on: older proposals are left.
-- synced_at is when the hourly run last looked at the repository's tickets, so that each is reached in turn.
CREATE TABLE repo_ticket_targets (
  repo_id INTEGER PRIMARY KEY REFERENCES repos(id) ON DELETE CASCADE,
  tracker_id INTEGER NOT NULL REFERENCES ticket_trackers(id) ON DELETE CASCADE,
  project TEXT NOT NULL,
  project_key TEXT NOT NULL,
  project_name TEXT NOT NULL,
  issue_type TEXT,
  auto_debt INTEGER NOT NULL DEFAULT 0,
  auto_proposals INTEGER NOT NULL DEFAULT 0,
  auto_since TEXT,
  synced_at TEXT,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_repo_ticket_targets_tracker ON repo_ticket_targets(tracker_id);

-- One ticket per repository and subject: 'debt:' and the rule and module as JSON, or 'proposal:' and its id. A row is
-- claimed as 'creating' before the tracker is asked, so two runs at once cannot both make one; ref is written into the
-- ticket, so a claim whose run died can find the ticket it made. last_count is the debt's size when last looked at.
CREATE TABLE ticket_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repo_id INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  ref TEXT NOT NULL,
  tracker_id INTEGER REFERENCES ticket_trackers(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('jira', 'linear')),
  external_id TEXT,
  external_key TEXT,
  url TEXT,
  state TEXT NOT NULL DEFAULT 'creating' CHECK (state IN ('creating', 'open', 'resolved')),
  last_count INTEGER,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (repo_id, subject)
);
CREATE INDEX idx_ticket_links_state ON ticket_links(state, repo_id);
