-- Billing through Chargebee: an organization's subscription, kept in step by Chargebee's webhooks, which Voxium answers
-- by reading the subscription back from Chargebee. Voxium keeps the plan and its dates, never payment details.
CREATE TABLE org_billing (
  org_id INTEGER PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL UNIQUE,
  subscription_id TEXT,
  -- The plan the subscription gives now: NULL when it gives none (cancelled, paused, not paid).
  plan TEXT CHECK (plan IN ('team', 'org')),
  item_price_id TEXT,
  status TEXT,
  -- When the current term ends, ISO 8601.
  term_end TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Whether a connected GitLab project is private or internal, which the free plan limits. Projects connected before
-- this count as private.
ALTER TABLE gitlab_projects ADD COLUMN is_private INTEGER NOT NULL DEFAULT 1;
