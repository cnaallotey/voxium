import { b64urlEncode } from "./crypto";
import type { D1Database } from "./d1";
import type { Role, UserRow } from "./store";

/** What Voxium keeps of an organization's single sign-on: its connection, its domains, and who is who at the provider. */

export interface SsoRow {
  id: number;
  org_id: number;
  issuer: string;
  client_id: string;
  secret_enc: string;
  epoch: number;
  tested_at: string | null;
  enabled: number;
  required: number;
}

export interface DomainRow {
  id: number;
  org_id: number;
  domain: string;
  token: string;
  verified_at: string | null;
}

export interface IdentityRow {
  sso_id: number;
  subject: string;
  user_id: number;
  email: string;
}

/** Domains an organization may list. More is no one company. */
export const MAX_DOMAINS = 20;

export const getSso = (db: D1Database, orgId: number) => db.prepare("SELECT * FROM org_sso WHERE org_id = ?").bind(orgId).first<SsoRow>();

/** The connection that signs in an address: turned on, of the organization that proved the address's domain is its own. */
export const ssoForDomain = (db: D1Database, domain: string) =>
  db.prepare("SELECT s.* FROM org_sso_domains d JOIN org_sso s ON s.org_id = d.org_id WHERE d.domain = ? AND d.verified_at IS NOT NULL AND s.enabled = 1").bind(domain).first<SsoRow>();

/**
 * Keep a connection. The same issuer and client id only get their new secret; anything else is another connection: the
 * old one goes, with who was linked to it and what it let in, and the new one is off until an Owner tested it.
 */
export async function saveSso(db: D1Database, s: { org_id: number; issuer: string; client_id: string; secret_enc: string; updated_by: number }): Promise<"new" | "secret"> {
  const now = await getSso(db, s.org_id);
  if (now && now.issuer === s.issuer && now.client_id === s.client_id) {
    await db.prepare("UPDATE org_sso SET secret_enc = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?").bind(s.secret_enc, s.updated_by, now.id).run();
    return "secret";
  }
  await removeSso(db, s.org_id);
  await db.prepare("INSERT INTO org_sso (org_id, issuer, client_id, secret_enc, updated_by) VALUES (?, ?, ?, ?, ?)").bind(s.org_id, s.issuer, s.client_id, s.secret_enc, s.updated_by).run();
  return "new";
}

/** Remove a connection: its sessions, who was linked to it, and the memberships people had only through it. */
export async function removeSso(db: D1Database, orgId: number): Promise<void> {
  await db.batch([db.prepare("DELETE FROM memberships WHERE org_id = ? AND via_sso = 1").bind(orgId), db.prepare("DELETE FROM org_sso WHERE org_id = ?").bind(orgId)]);
}

/** A sign-in by an Owner finished: the connection works as it is set now. */
export const markTested = (db: D1Database, id: number) => db.prepare("UPDATE org_sso SET tested_at = datetime('now') WHERE id = ?").bind(id).run();

/** Turn a tested connection on. False when it was not tested, or no domain is proved. */
export async function enableSso(db: D1Database, orgId: number): Promise<boolean> {
  const row = await db
    .prepare(
      `UPDATE org_sso SET enabled = 1, updated_at = datetime('now') WHERE org_id = ? AND tested_at IS NOT NULL
         AND EXISTS (SELECT 1 FROM org_sso_domains d WHERE d.org_id = org_sso.org_id AND d.verified_at IS NOT NULL) RETURNING id`,
    )
    .bind(orgId)
    .first();
  return row !== null;
}

const OFF = "UPDATE org_sso SET enabled = 0, required = 0, epoch = epoch + 1, updated_at = datetime('now') WHERE org_id = ?";

/** Turn a connection off: every session it made ends, and other ways of signing in open the organization again. */
export const disableSso = (db: D1Database, orgId: number) => db.prepare(OFF).bind(orgId).run();

/** Require the sign-on, or stop. Only one that is on can be required. */
export async function requireSso(db: D1Database, orgId: number, required: boolean): Promise<boolean> {
  return (await db.prepare("UPDATE org_sso SET required = ?, updated_at = datetime('now') WHERE org_id = ? AND enabled = 1 RETURNING id").bind(required ? 1 : 0, orgId).first()) !== null;
}

// ---- Domains ----

export const listDomains = async (db: D1Database, orgId: number): Promise<DomainRow[]> =>
  (await db.prepare("SELECT id, org_id, domain, token, verified_at FROM org_sso_domains WHERE org_id = ? ORDER BY domain").bind(orgId).all<DomainRow>()).results;

export const verifiedDomains = async (db: D1Database, orgId: number): Promise<string[]> => (await listDomains(db, orgId)).filter((d) => d.verified_at).map((d) => d.domain);

/** Whether another organization proved this domain is its own. */
export const domainTaken = async (db: D1Database, orgId: number, domain: string): Promise<boolean> =>
  (await db.prepare("SELECT 1 AS x FROM org_sso_domains WHERE domain = ? AND org_id != ? AND verified_at IS NOT NULL").bind(domain, orgId).first()) !== null;

/** List a domain as the organization's, to be proved, with a value of its own for the DNS record. */
export async function addDomain(db: D1Database, orgId: number, domain: string, userId: number): Promise<boolean> {
  const row = await db
    .prepare(
      `INSERT INTO org_sso_domains (org_id, domain, token, created_by) SELECT ?, ?, ?, ?
       WHERE (SELECT COUNT(*) FROM org_sso_domains WHERE org_id = ?) < ? ON CONFLICT DO NOTHING RETURNING id`,
    )
    .bind(orgId, domain, b64urlEncode(crypto.getRandomValues(new Uint8Array(24))), userId, orgId, MAX_DOMAINS)
    .first();
  return row !== null;
}

/** Note that DNS proved a domain. False when another organization proved it first: the index lets one have it. */
export async function markDomainVerified(db: D1Database, orgId: number, id: number): Promise<boolean> {
  try {
    const row = await db.prepare("UPDATE org_sso_domains SET verified_at = COALESCE(verified_at, datetime('now')) WHERE id = ? AND org_id = ? RETURNING id").bind(id, orgId).first();
    return row !== null;
  } catch (err) {
    if (/UNIQUE constraint failed/i.test(String((err as Error)?.message ?? err))) return false;
    throw err;
  }
}

/**
 * Remove a domain, and what depended on it: who was linked by an address in it, the memberships they had only through
 * that, and every session the connection made. Without a proved domain left, the connection is off.
 */
export async function removeDomain(db: D1Database, orgId: number, id: number): Promise<DomainRow | null> {
  const row = await db.prepare("SELECT id, org_id, domain, token, verified_at FROM org_sso_domains WHERE id = ? AND org_id = ?").bind(id, orgId).first<DomainRow>();
  if (!row) return null;
  if (!row.verified_at) {
    await db.prepare("DELETE FROM org_sso_domains WHERE id = ?").bind(id).run();
    return row;
  }
  const linked = "SELECT i.user_id FROM org_sso_identities i JOIN org_sso s ON s.id = i.sso_id WHERE s.org_id = ? AND substr(i.email, instr(i.email, '@') + 1) = ?";
  await db.batch([
    db.prepare(`DELETE FROM memberships WHERE org_id = ? AND via_sso = 1 AND user_id IN (${linked})`).bind(orgId, orgId, row.domain),
    db
      .prepare("DELETE FROM org_sso_identities WHERE sso_id = (SELECT id FROM org_sso WHERE org_id = ?) AND substr(email, instr(email, '@') + 1) = ?")
      .bind(orgId, row.domain),
    db.prepare("DELETE FROM org_sso_domains WHERE id = ?").bind(id),
    db.prepare("UPDATE org_sso SET epoch = epoch + 1 WHERE org_id = ?").bind(orgId),
    db.prepare(`${OFF} AND NOT EXISTS (SELECT 1 FROM org_sso_domains d WHERE d.org_id = org_sso.org_id AND d.verified_at IS NOT NULL)`).bind(orgId),
  ]);
  return row;
}

// ---- Who is who ----

export const ssoUser = (db: D1Database, ssoId: number, subject: string) =>
  db.prepare("SELECT u.* FROM org_sso_identities i JOIN users u ON u.id = i.user_id WHERE i.sso_id = ? AND i.subject = ?").bind(ssoId, subject).first<UserRow>();

export const identityOf = (db: D1Database, ssoId: number, userId: number) =>
  db.prepare("SELECT sso_id, subject, user_id, email FROM org_sso_identities WHERE sso_id = ? AND user_id = ?").bind(ssoId, userId).first<IdentityRow>();

/** Link someone at the provider to an account. False when either is linked already. */
export async function linkSso(db: D1Database, i: IdentityRow): Promise<boolean> {
  const row = await db
    .prepare("INSERT INTO org_sso_identities (sso_id, subject, user_id, email) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING user_id")
    .bind(i.sso_id, i.subject, i.user_id, i.email)
    .first();
  return row !== null;
}

/** A sign-in by someone linked: when, and the address they have at the provider now. */
export const touchSso = (db: D1Database, ssoId: number, subject: string, email: string) =>
  db.prepare("UPDATE org_sso_identities SET email = ?, last_at = datetime('now') WHERE sso_id = ? AND subject = ?").bind(email, ssoId, subject).run();

/** Disconnect someone's company account: what it proved ends, and so does a membership they had only through it. */
export async function unlinkSso(db: D1Database, orgId: number, userId: number): Promise<boolean> {
  const gone = await db.prepare("DELETE FROM org_sso_identities WHERE user_id = ? AND sso_id = (SELECT id FROM org_sso WHERE org_id = ?) RETURNING user_id").bind(userId, orgId).first();
  if (gone) await db.prepare("DELETE FROM memberships WHERE user_id = ? AND org_id = ? AND via_sso = 1").bind(userId, orgId).run();
  return gone !== null;
}

/** Join a workspace as a Member through its provider. Someone already in it keeps the role they have. */
export async function joinBySso(db: D1Database, orgId: number, userId: number, max: number): Promise<boolean> {
  const row = await db
    .prepare(
      `INSERT INTO memberships (user_id, org_id, role, state, via_sso) SELECT ?, ?, 'member', 'active', 1
       WHERE (SELECT COUNT(*) FROM memberships WHERE org_id = ? AND state = 'active') < ? ON CONFLICT DO NOTHING RETURNING user_id`,
    )
    .bind(userId, orgId, orgId, max)
    .first();
  return row !== null;
}

export interface SsoOrgOf {
  org_id: number;
  account_login: string;
  role: Role;
  required: number;
  /** The address of their company account, when it is connected. */
  email: string | null;
}

/** The organizations someone belongs to that have their own sign-on turned on, and how theirs stands. */
export async function ssoOrgsOf(db: D1Database, userId: number): Promise<SsoOrgOf[]> {
  return (
    await db
      .prepare(
        `SELECT s.org_id, o.account_login, m.role, s.required, i.email FROM memberships m JOIN org_sso s ON s.org_id = m.org_id AND s.enabled = 1 JOIN orgs o ON o.id = s.org_id
         LEFT JOIN org_sso_identities i ON i.sso_id = s.id AND i.user_id = m.user_id WHERE m.user_id = ? AND m.state = 'active' ORDER BY o.account_login`,
      )
      .bind(userId)
      .all<SsoOrgOf>()
  ).results;
}

/** How many people signed in through the connection at least once. */
export const linkedCount = async (db: D1Database, ssoId: number): Promise<number> =>
  (await db.prepare("SELECT COUNT(*) AS n FROM org_sso_identities WHERE sso_id = ?").bind(ssoId).first<{ n: number }>())?.n ?? 0;
