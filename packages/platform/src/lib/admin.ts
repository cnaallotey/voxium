import { currentUser } from "./auth";
import type { D1Database } from "./d1";
import { getEnv, type Env } from "./env";
import { personal } from "./session-access";
import type { UserRow } from "./store";

/**
 * The operators of this Voxium. An admin is an account signed in with a verified address that ADMIN_EMAILS lists
 * (comma separated), so the list lives in the deployment's settings, never in the code. Everyone else is told there is
 * nothing at /admin.
 */
export function adminEmails(env: Pick<Env, "ADMIN_EMAILS">): Set<string> {
  return new Set((env.ADMIN_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean));
}

export const isAdmin = (env: Pick<Env, "ADMIN_EMAILS">, user: Pick<UserRow, "email" | "email_verified"> | null): boolean =>
  !!user && user.email_verified === 1 && !!user.email && adminEmails(env).has(user.email.toLowerCase());

/** The signed-in admin, or null: never for a session that only a company's provider vouched for. */
export async function currentAdmin(): Promise<{ env: Env; admin: UserRow } | null> {
  const env = getEnv();
  const user = personal(await currentUser());
  return user && isAdmin(env, user) ? { env, admin: user } : null;
}

export async function adminAudit(db: D1Database, admin: UserRow, action: string, target: number | null, detail?: string): Promise<void> {
  await db
    .prepare("INSERT INTO admin_audit (admin_id, admin_email, action, target_user_id, detail) VALUES (?, ?, ?, ?, ?)")
    .bind(admin.id, admin.email ?? admin.login, action, target, detail?.slice(0, 500) ?? null)
    .run();
}

export interface AdminUserRow extends UserRow {
  created_at: string;
  suspended_at: string | null;
  suspended_reason: string | null;
  orgs: number;
  has_password: number;
  identities: string | null;
}

const USER_COLUMNS = `u.*, (SELECT COUNT(*) FROM memberships m WHERE m.user_id = u.id AND m.state = 'active') AS orgs,
  EXISTS (SELECT 1 FROM user_passwords p WHERE p.user_id = u.id) AS has_password,
  (SELECT GROUP_CONCAT(provider) FROM user_identities i WHERE i.user_id = u.id) AS identities`;

/** Accounts, newest first, filtered by address, login or name, 50 a page. */
export async function listUsers(db: D1Database, q: string, page: number, status: "" | "suspended" | "unverified"): Promise<{ rows: AdminUserRow[]; total: number }> {
  const where: string[] = [];
  const binds: unknown[] = [];
  if (q) {
    where.push("(u.email LIKE ? ESCAPE '\\' OR u.login LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\')");
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    binds.push(like, like, like);
  }
  if (status === "suspended") where.push("u.suspended_at IS NOT NULL");
  if (status === "unverified") where.push("u.email IS NOT NULL AND u.email_verified = 0");
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = (await db.prepare(`SELECT COUNT(*) AS n FROM users u ${w}`).bind(...binds).first<{ n: number }>())?.n ?? 0;
  const rows = (
    await db
      .prepare(`SELECT ${USER_COLUMNS} FROM users u ${w} ORDER BY u.id DESC LIMIT 50 OFFSET ?`)
      .bind(...binds, Math.max(0, page - 1) * 50)
      .all<AdminUserRow>()
  ).results;
  return { rows, total };
}

export const adminUser = (db: D1Database, id: number) => db.prepare(`SELECT ${USER_COLUMNS} FROM users u WHERE u.id = ?`).bind(id).first<AdminUserRow>();

export async function userMemberships(db: D1Database, id: number): Promise<Array<{ org_id: number; account_login: string; account_type: string; role: string; state: string }>> {
  return (
    await db
      .prepare("SELECT m.org_id, o.account_login, o.account_type, m.role, m.state FROM memberships m JOIN orgs o ON o.id = m.org_id WHERE m.user_id = ? ORDER BY o.account_login")
      .bind(id)
      .all<{ org_id: number; account_login: string; account_type: string; role: string; state: string }>()
  ).results;
}

/** Workspaces where this account is the only Owner: deleting it would leave them without one. */
export async function soleOwnerOf(db: D1Database, id: number): Promise<string[]> {
  return (
    await db
      .prepare(
        `SELECT o.account_login FROM memberships m JOIN orgs o ON o.id = m.org_id
         WHERE m.user_id = ? AND m.role = 'owner' AND o.account_type = 'Workspace'
           AND (SELECT COUNT(*) FROM memberships x WHERE x.org_id = m.org_id AND x.role = 'owner' AND x.state = 'active') = 1`,
      )
      .bind(id)
      .all<{ account_login: string }>()
  ).results.map((r) => r.account_login);
}

export interface PlatformStats {
  users: number;
  verified: number;
  suspended: number;
  signups7: number;
  signups30: number;
  methods: { password: number; github: number; gitlab: number; google: number };
  orgs: number;
  workspaces: number;
  repos: number;
  activeRepos: number;
  gitlab: number;
  checks7: number;
  aiDrafts7: number;
  advisory7: number;
  signupsByDay: Array<{ day: string; n: number }>;
}

export async function platformStats(db: D1Database, now = new Date()): Promise<PlatformStats> {
  const one = async (sql: string, ...b: unknown[]) => (await db.prepare(sql).bind(...b).first<{ n: number }>())?.n ?? 0;
  const days = Array.from({ length: 30 }, (_, i) => new Date(now.getTime() - (29 - i) * 86_400_000).toISOString().slice(0, 10));
  const byDay = new Map(
    (
      await db
        .prepare("SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS n FROM users WHERE created_at >= ? GROUP BY day")
        .bind(`${days[0]} 00:00:00`)
        .all<{ day: string; n: number }>()
    ).results.map((r) => [r.day, r.n]),
  );
  return {
    users: await one("SELECT COUNT(*) AS n FROM users"),
    verified: await one("SELECT COUNT(*) AS n FROM users WHERE email_verified = 1"),
    suspended: await one("SELECT COUNT(*) AS n FROM users WHERE suspended_at IS NOT NULL"),
    signups7: await one("SELECT COUNT(*) AS n FROM users WHERE created_at >= datetime('now', '-7 days')"),
    signups30: await one("SELECT COUNT(*) AS n FROM users WHERE created_at >= datetime('now', '-30 days')"),
    methods: {
      password: await one("SELECT COUNT(*) AS n FROM user_passwords"),
      github: await one("SELECT COUNT(*) AS n FROM users WHERE github_id > 0"),
      gitlab: await one("SELECT COUNT(*) AS n FROM user_identities WHERE provider = 'gitlab'"),
      google: await one("SELECT COUNT(*) AS n FROM user_identities WHERE provider = 'google'"),
    },
    orgs: await one("SELECT COUNT(*) AS n FROM orgs WHERE account_type != 'Workspace'"),
    workspaces: await one("SELECT COUNT(*) AS n FROM orgs WHERE account_type = 'Workspace'"),
    repos: await one("SELECT COUNT(*) AS n FROM repos"),
    activeRepos: await one("SELECT COUNT(*) AS n FROM repos WHERE status = 'active'"),
    gitlab: await one("SELECT COUNT(*) AS n FROM gitlab_projects"),
    checks7:
      (await one("SELECT COUNT(*) AS n FROM analyses WHERE kind = 'pr_check' AND created_at >= datetime('now', '-7 days')")) +
      (await one("SELECT COUNT(*) AS n FROM gitlab_checks WHERE created_at >= datetime('now', '-7 days')")) +
      (await one("SELECT COUNT(*) AS n FROM bitbucket_checks WHERE created_at >= datetime('now', '-7 days')")),
    aiDrafts7: await one("SELECT COUNT(*) AS n FROM rule_draft_runs WHERE created_at >= datetime('now', '-7 days')"),
    advisory7:
      (await one("SELECT COUNT(*) AS n FROM advisory_runs WHERE created_at >= datetime('now', '-7 days')")) +
      (await one("SELECT COUNT(*) AS n FROM gitlab_advisory_runs WHERE created_at >= datetime('now', '-7 days')")) +
      (await one("SELECT COUNT(*) AS n FROM bitbucket_advisory_runs WHERE created_at >= datetime('now', '-7 days')")),
    signupsByDay: days.map((d) => ({ day: d, n: byDay.get(d) ?? 0 })),
  };
}

export async function recentAdminAudit(db: D1Database, limit = 30): Promise<Array<{ admin_email: string; action: string; target_user_id: number | null; detail: string | null; created_at: string }>> {
  return (await db.prepare("SELECT admin_email, action, target_user_id, detail, created_at FROM admin_audit ORDER BY id DESC LIMIT ?").bind(limit).all<{ admin_email: string; action: string; target_user_id: number | null; detail: string | null; created_at: string }>()).results;
}
