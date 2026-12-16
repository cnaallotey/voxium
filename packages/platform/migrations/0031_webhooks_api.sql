-- Outgoing webhooks, Teams and Discord beside Slack, and the tokens of the public API.

-- The other chat channels share Slack's choice of events. Each address is encrypted, as Slack's is.
ALTER TABLE org_notifications ADD COLUMN teams_url_enc TEXT;
ALTER TABLE org_notifications ADD COLUMN teams_hint TEXT;
ALTER TABLE org_notifications ADD COLUMN discord_url_enc TEXT;
ALTER TABLE org_notifications ADD COLUMN discord_hint TEXT;

-- Where an organization's events go. The address can carry a secret of the receiver's in its path or query, so it is
-- encrypted and only its host and last characters are shown; the signing secret is encrypted and shown once. events is a
-- JSON array of event names. failures counts the deliveries given up in a row: at a set number the endpoint is turned off.
CREATE TABLE webhook_endpoints (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  url_enc TEXT NOT NULL,
  url_host TEXT NOT NULL,
  url_hint TEXT NOT NULL,
  secret_enc TEXT NOT NULL,
  events TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  failures INTEGER NOT NULL DEFAULT 0,
  disabled_at TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_webhook_endpoints_org ON webhook_endpoints(org_id);

-- One row an event and endpoint: the delivery log, and what is still to be tried again. body is the payload, names and
-- counts only, kept just until it was delivered or given up. Rows are deleted after two weeks.
CREATE TABLE webhook_deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  endpoint_id INTEGER NOT NULL REFERENCES webhook_endpoints(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL,
  event TEXT NOT NULL,
  body TEXT,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'delivered', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  status_code INTEGER,
  error TEXT,
  next_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (endpoint_id, event_id)
);
CREATE INDEX idx_webhook_deliveries_due ON webhook_deliveries(next_at) WHERE state = 'pending';
CREATE INDEX idx_webhook_deliveries_age ON webhook_deliveries(created_at);

-- Tokens of the public API. They are in a table of their own, apart from the repository tokens of api_tokens, so that
-- neither kind is ever looked up as the other. They only read. window_start (an hour, counted from 1970) and
-- window_count are the request limit: one row updated a request.
CREATE TABLE org_api_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  prefix TEXT NOT NULL,
  all_repos INTEGER NOT NULL CHECK (all_repos IN (0, 1)),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT,
  window_start INTEGER NOT NULL DEFAULT 0,
  window_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_org_api_tokens_org ON org_api_tokens(org_id, id);

-- The repositories a token is for, when it is not for all. repo_id is the id in repos, gitlab_projects or
-- bitbucket_repos, by host; whether it is still the organization's is asked again on every request.
CREATE TABLE org_api_token_repos (
  token_id INTEGER NOT NULL REFERENCES org_api_tokens(id) ON DELETE CASCADE,
  host TEXT NOT NULL CHECK (host IN ('github', 'gitlab', 'bitbucket')),
  repo_id INTEGER NOT NULL,
  PRIMARY KEY (token_id, host, repo_id)
);
