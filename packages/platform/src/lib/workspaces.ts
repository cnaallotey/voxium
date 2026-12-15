import type { D1Database } from "./d1";
import type { Role } from "./store";

/**
 * Workspaces: organizations of Voxium's own, for teams whose code is not in a GitHub organization (a GitLab project, or
 * none yet). Their people and roles are kept here: whoever creates one is its Owner, and Owners invite others by email
 * and give them roles. An organization always keeps an Owner.
 */

export const MAX_WORKSPACES_PER_USER = 5;
export const MAX_MEMBERS = 200;
const ROLES: Role[] = ["owner", "team_leader", "member"];
export const isRole = (r: string): r is Role => (ROLES as string[]).includes(r);

/** A workspace name: letters, digits, spaces and a few marks, 2 to 60 characters. */
export const workspaceName = (s: string) => {
  const name = s.replace(/[\p{C}]+/gu, " ").replace(/\s+/g, " ").trim();
  return /^[\p{L}\p{N}][\p{L}\p{N} ._&'-]{1,59}$/u.test(name) ? name : null;
};

/** A new workspace with its creator as Owner, or null when they have as many as allowed. */
export async function createWorkspace(db: D1Database, userId: number, name: string): Promise<number | null> {
  const owned = await db
    .prepare("SELECT COUNT(*) AS n FROM memberships m JOIN orgs o ON o.id = m.org_id WHERE m.user_id = ? AND m.role = 'owner' AND o.account_type = 'Workspace'")
    .bind(userId)
    .first<{ n: number }>();
  if ((owned?.n ?? 0) >= MAX_WORKSPACES_PER_USER) return null;
  // No GitHub installation: a negative id, which GitHub never gives, keeps the column unique without one.
  for (let i = 0; i < 3; i++) {
    const fake = -(Math.floor(Math.random() * 2 ** 46) + 1);
    const org = await db
      .prepare("INSERT INTO orgs (installation_id, account_login, account_type) VALUES (?, ?, 'Workspace') ON CONFLICT DO NOTHING RETURNING id")
      .bind(fake, name)
      .first<{ id: number }>();
    if (!org) continue;
    await db.prepare("INSERT INTO memberships (user_id, org_id, role, state) VALUES (?, ?, 'owner', 'active')").bind(userId, org.id).run();
    return org.id;
  }
  return null;
}

async function owners(db: D1Database, orgId: number): Promise<number> {
  return (await db.prepare("SELECT COUNT(*) AS n FROM memberships WHERE org_id = ? AND role = 'owner' AND state = 'active'").bind(orgId).first<{ n: number }>())?.n ?? 0;
}

/** Give a member another role. False when it would leave the workspace without an Owner, or they are not a member. */
export async function setMemberRole(db: D1Database, orgId: number, userId: number, role: Role): Promise<boolean> {
  const now = await db.prepare("SELECT role FROM memberships WHERE org_id = ? AND user_id = ? AND state = 'active'").bind(orgId, userId).first<{ role: Role }>();
  if (!now) return false;
  if (now.role === "owner" && role !== "owner" && (await owners(db, orgId)) <= 1) return false;
  await db.prepare("UPDATE memberships SET role = ?, via_sso = 0 WHERE org_id = ? AND user_id = ?").bind(role, orgId, userId).run();
  return true;
}

/** Remove a member. Unless they leave by their own choice, the workspace's single sign-on does not bring them back. */
export async function removeMember(db: D1Database, orgId: number, userId: number, left = false): Promise<boolean> {
  const now = await db.prepare("SELECT role FROM memberships WHERE org_id = ? AND user_id = ? AND state = 'active'").bind(orgId, userId).first<{ role: Role }>();
  if (!now) return false;
  if (now.role === "owner" && (await owners(db, orgId)) <= 1) return false;
  await db.batch([
    db.prepare("DELETE FROM memberships WHERE org_id = ? AND user_id = ?").bind(orgId, userId),
    ...(left ? [] : [db.prepare("INSERT INTO org_sso_removed (org_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING").bind(orgId, userId)]),
  ]);
  return true;
}

/** Whether an Owner removed someone, and nobody invited them since. */
export const wasRemoved = async (db: D1Database, orgId: number, userId: number): Promise<boolean> =>
  (await db.prepare("SELECT 1 AS x FROM org_sso_removed WHERE org_id = ? AND user_id = ?").bind(orgId, userId).first()) !== null;

/** Join a workspace with the role of an invitation. A member already keeps the higher of the two roles. */
export async function joinWorkspace(db: D1Database, orgId: number, userId: number, role: Role): Promise<void> {
  const rank = (r: string) => ROLES.length - ROLES.indexOf(r as Role);
  const now = await db.prepare("SELECT role FROM memberships WHERE org_id = ? AND user_id = ?").bind(orgId, userId).first<{ role: Role }>();
  const keep = now && rank(now.role) > rank(role) ? now.role : role;
  await db.batch([
    db
      .prepare("INSERT INTO memberships (user_id, org_id, role, state) VALUES (?, ?, ?, 'active') ON CONFLICT (user_id, org_id) DO UPDATE SET role = excluded.role, state = 'active', via_sso = 0")
      .bind(userId, orgId, keep),
    db.prepare("DELETE FROM org_sso_removed WHERE org_id = ? AND user_id = ?").bind(orgId, userId),
  ]);
}

export async function pendingInvites(db: D1Database, orgId: number): Promise<Array<{ email: string; role: string; expires_at: string }>> {
  return (
    await db
      .prepare("SELECT email, role, expires_at FROM email_tokens WHERE org_id = ? AND purpose = 'invite' AND used_at IS NULL AND expires_at > datetime('now') ORDER BY email")
      .bind(orgId)
      .all<{ email: string; role: string; expires_at: string }>()
  ).results;
}

export const revokeInvites = (db: D1Database, orgId: number, email: string) =>
  db.prepare("UPDATE email_tokens SET used_at = datetime('now') WHERE org_id = ? AND purpose = 'invite' AND email = ? AND used_at IS NULL").bind(orgId, email).run();

export async function memberCount(db: D1Database, orgId: number): Promise<number> {
  return (await db.prepare("SELECT COUNT(*) AS n FROM memberships WHERE org_id = ? AND state = 'active'").bind(orgId).first<{ n: number }>())?.n ?? 0;
}
