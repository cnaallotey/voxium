-- An organization's system map, a new row for each version, never changed or removed: its services, the repositories they
-- live in, the contracts they serve and who uses each one. Each repository takes its part into its own
-- voxium/architecture.json through an approved pull request. Enforcement reads only the repo's file, so saving a version
-- changes no repo.
CREATE TABLE org_system_maps (
  org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version >= 1),
  map_json TEXT NOT NULL,
  note TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (org_id, version)
);

-- The next version while it is previewed, one an organization, before someone saves it.
CREATE TABLE org_system_drafts (
  org_id INTEGER PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE,
  based_on INTEGER NOT NULL,
  map_json TEXT NOT NULL,
  note TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Slack notices of breaking contract changes, approved and merged. On unless an Owner turns them off.
ALTER TABLE org_notifications ADD COLUMN on_contract INTEGER NOT NULL DEFAULT 1;
