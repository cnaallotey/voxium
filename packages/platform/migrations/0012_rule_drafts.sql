-- Rules drafted from a sentence by a model. One row a draft, for the daily caps of a person and an organization.
-- Neither the sentence nor what the model answered is kept.
CREATE TABLE rule_draft_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_rule_draft_runs_org ON rule_draft_runs(org_id, created_at);
CREATE INDEX idx_rule_draft_runs_user ON rule_draft_runs(user_id, created_at);
