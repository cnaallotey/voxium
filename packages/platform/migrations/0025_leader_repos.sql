-- Team Leaders scoped to chosen repositories. A Team Leader whose membership has repo_scope 0 leads every repository of
-- the organization; with 1, only those listed in leader_repos, and is a Member in the others, also when none is left
-- there because the repositories were removed. Owners choose this on the People page.
ALTER TABLE memberships ADD COLUMN repo_scope INTEGER NOT NULL DEFAULT 0;
CREATE TABLE leader_repos (
  org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  repo_id INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  PRIMARY KEY (org_id, user_id, repo_id)
);
CREATE INDEX idx_leader_repos_repo ON leader_repos(repo_id);
