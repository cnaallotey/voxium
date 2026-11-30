-- Notifications. An organization's Slack incoming webhook, encrypted, and which events it gets; each person's address
-- for the weekly email digest; and the reminders already sent, so that each is sent once.
CREATE TABLE org_notifications (
  org_id INTEGER PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE,
  slack_url_enc TEXT,
  slack_hint TEXT,
  on_proposal INTEGER NOT NULL DEFAULT 1,
  on_violation INTEGER NOT NULL DEFAULT 1,
  on_expiring INTEGER NOT NULL DEFAULT 1,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE notify_emails (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  weekly INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE notify_sent (
  key TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
