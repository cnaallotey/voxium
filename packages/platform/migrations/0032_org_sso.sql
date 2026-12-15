-- Single sign-on: an organization's people sign in through its own OpenID Connect provider.
--
-- org_sso is the connection, one per organization. Its id is never used again, and epoch goes up whenever what a sign-in
-- proved may no longer hold (turned off, a domain removed), so a session made before stops counting. tested_at is when an
-- Owner last finished a sign-in with it: it cannot be turned on before. Another issuer or client id is another connection.
CREATE TABLE org_sso (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL UNIQUE REFERENCES orgs(id) ON DELETE CASCADE,
  issuer TEXT NOT NULL,
  client_id TEXT NOT NULL,
  -- Encrypted: Voxium needs the secret itself to trade a code for a token.
  secret_enc TEXT NOT NULL,
  epoch INTEGER NOT NULL DEFAULT 1,
  tested_at TEXT,
  enabled INTEGER NOT NULL DEFAULT 0,
  -- 1: only a session that signed in through this connection opens the organization.
  required INTEGER NOT NULL DEFAULT 0,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (required = 0 OR enabled = 1),
  CHECK (enabled = 0 OR tested_at IS NOT NULL)
);

-- Email domains an organization says are its own, and when DNS proved it. Several may claim one; only one can prove it.
CREATE TABLE org_sso_domains (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  domain TEXT NOT NULL,
  token TEXT NOT NULL,
  verified_at TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (org_id, domain)
);
CREATE UNIQUE INDEX idx_org_sso_domains_verified ON org_sso_domains(domain) WHERE verified_at IS NOT NULL;

-- Who someone at the provider is in Voxium: the provider's subject, never the address alone. One account each way.
CREATE TABLE org_sso_identities (
  sso_id INTEGER NOT NULL REFERENCES org_sso(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (sso_id, subject),
  UNIQUE (sso_id, user_id)
);
CREATE INDEX idx_org_sso_identities_user ON org_sso_identities(user_id);

-- People an Owner removed from a workspace. Its provider may still vouch for them, and does not bring them back: only
-- another invitation does, which takes them off this list.
CREATE TABLE org_sso_removed (
  org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (org_id, user_id)
);

-- 1: a Member of a workspace only because they signed in through its provider, so the membership ends with it. An
-- invitation, or a role an Owner gives, makes it their own (0).
ALTER TABLE memberships ADD COLUMN via_sso INTEGER NOT NULL DEFAULT 0;
