-- Accounts that stand on their own: an email address with a password, and GitHub, GitLab and Google as ways to sign
-- in. A user without GitHub has a negative github_id, which no GitHub account has, so no GitHub check can match them;
-- linking GitHub sets the real one. Workspaces are organizations without a GitHub installation (a negative
-- installation_id, account_type 'Workspace'), whose roles Voxium keeps.
ALTER TABLE users ADD COLUMN email TEXT;
ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;
-- Raised when the password changes or is reset, so every session made before stops working.
ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX idx_users_email ON users(email) WHERE email IS NOT NULL;

CREATE TABLE user_passwords (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  hash TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE user_identities (
  provider TEXT NOT NULL CHECK (provider IN ('gitlab', 'google')),
  subject TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (provider, subject)
);
CREATE INDEX idx_user_identities_user ON user_identities(user_id);

-- Links sent by email: to verify an address, reset a password, or join a workspace. Kept as hashes, used once.
CREATE TABLE email_tokens (
  token_hash TEXT PRIMARY KEY,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify', 'reset', 'invite')),
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  org_id INTEGER REFERENCES orgs(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX idx_email_tokens_org ON email_tokens(org_id, purpose);

-- Attempts at signing in, signing up and asking for a reset, for rate limits. Only a key (an address or an IP, hashed)
-- and the time.
CREATE TABLE auth_attempts (
  key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_auth_attempts ON auth_attempts(key, created_at);
