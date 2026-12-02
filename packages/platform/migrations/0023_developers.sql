-- Developers, for plans priced by them: each person who opened a pull request or merge request Voxium checked for an
-- organization, by their GitHub or GitLab id, and when they last did. Rows older than 60 days are deleted.
CREATE TABLE contributors (
  org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  who TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  PRIMARY KEY (org_id, who)
);
CREATE INDEX idx_contributors_seen ON contributors(org_id, last_seen);

-- The developers beyond those a plan includes, as last sent to Chargebee, and when.
ALTER TABLE org_billing ADD COLUMN extra_developers INTEGER NOT NULL DEFAULT 0;
ALTER TABLE org_billing ADD COLUMN developers_synced_at TEXT;
