import type { D1Database } from "./d1";

/**
 * What a session may open, by how it was made. Someone who signed in their own way (a password, GitHub, GitLab, Google)
 * opens their organizations, except one that requires its own single sign-on. Signing in through an organization's
 * provider proves who they are to that organization alone: whoever runs the provider decides what it says, so a session
 * made only by it opens that organization, and nothing else of the account.
 */

/** One sign-in through an organization's provider, as the session keeps it. */
export interface SsoProof {
  /** The organization. */
  o: number;
  /** The connection's id and epoch it was made with: another connection, or a later epoch, and it no longer counts. */
  c: number;
  e: number;
  /** When it runs out, unix seconds. */
  x: number;
}

export interface SessionAccess {
  /** True when only an organization's provider vouched for this session. */
  only: boolean;
  /** The proofs that still count, as currentUser checked them against the database. */
  proofs: SsoProof[];
  /** When the session ends, unix seconds. */
  exp?: number;
}

/**
 * Who is asking, for the functions that say what someone may open. Pass the signed-in user from currentUser(), which
 * carries the session's access; without one, the person counts as signed in their own way, with no proof of any
 * organization's sign-on.
 */
export interface Who {
  id: number;
  access?: SessionAccess;
}

export const hasProof = (who: Who, orgId: number): boolean => !!who.access?.proofs.some((p) => p.o === orgId);

/**
 * The signed-in person when they signed in their own way, otherwise null. Whatever changes the account itself, or
 * belongs to it rather than to one organization, asks this: an organization's provider must never reach it.
 */
export const personal = <T extends Who>(user: T | null): T | null => (user && !user.access?.only ? user : null);

export const ONLY_SSO = "You signed in with your company's account, which cannot change your Voxium account. Sign out, then sign in your own way. Without one, choose a password with Forgot your password.";

/**
 * SQL that keeps the memberships (m) this person's session may open, and the values it takes. An organization with a
 * proof is open; any other only to a session of their own, and only when it does not require its sign-on.
 */
export const OPEN_TO = `(m.org_id IN (SELECT value FROM json_each(?)) OR (? = 0 AND NOT EXISTS (SELECT 1 FROM org_sso s WHERE s.org_id = m.org_id AND s.required = 1)))`;
export const openTo = (who: Who): [string, number] => [JSON.stringify((who.access?.proofs ?? []).map((p) => p.o)), who.access?.only ? 1 : 0];

/**
 * The proofs of a session that still count: not run out, for the connection as it is now and turned on, and for someone
 * still linked to it.
 */
export async function standingProofs(db: D1Database, userId: number, proofs: SsoProof[], now = Date.now()): Promise<SsoProof[]> {
  const live = proofs.filter((p) => p.x > now / 1000);
  if (!live.length) return [];
  const rows = (
    await db
      .prepare(
        `SELECT s.org_id, s.id, s.epoch FROM org_sso s JOIN org_sso_identities i ON i.sso_id = s.id AND i.user_id = ?
         WHERE s.enabled = 1 AND s.org_id IN (SELECT value FROM json_each(?))`,
      )
      .bind(userId, JSON.stringify(live.map((p) => p.o)))
      .all<{ org_id: number; id: number; epoch: number }>()
  ).results;
  return live.filter((p) => rows.some((r) => r.org_id === p.o && r.id === p.c && r.epoch === p.e));
}

/**
 * Access for the weekly email, which no session asks for: an organization that requires its sign-on is only written
 * about to a verified address in a domain it proved is its own, which ends with the person's mailbox there.
 */
export async function mailAccess(db: D1Database, email: string): Promise<SessionAccess> {
  const rows = (
    await db
      .prepare("SELECT org_id FROM org_sso_domains WHERE domain = ? AND verified_at IS NOT NULL")
      .bind(email.toLowerCase().split("@")[1] ?? "")
      .all<{ org_id: number }>()
  ).results;
  return { only: false, proofs: rows.map((r) => ({ o: r.org_id, c: 0, e: 0, x: 0 })) };
}
