/**
 * Team Leaders scoped to chosen repositories. With no repositories chosen a Team Leader leads all of them, as before;
 * with some, they lead only those and are a Member in the others: they cannot approve changes to the rules there, in
 * Voxium or with a GitHub review. Owners mirror GitHub and are never scoped.
 */
import type { D1Database } from "./d1";
import type { Role } from "./store";

/** Repositories a Team Leader may choose. More is no scope. */
export const MAX_LEADER_REPOS = 200;

/**
 * The repositories someone leads, or null for all of them. A scoped Team Leader whose repositories were all removed
 * leads none, never all.
 */
export async function leaderRepos(db: D1Database, orgId: number, userId: number): Promise<number[] | null> {
  const m = await db.prepare("SELECT repo_scope FROM memberships WHERE org_id = ? AND user_id = ?").bind(orgId, userId).first<{ repo_scope: number }>();
  if (!m?.repo_scope) return null;
  const rows = (await db.prepare("SELECT repo_id FROM leader_repos WHERE org_id = ? AND user_id = ? ORDER BY repo_id").bind(orgId, userId).all<{ repo_id: number }>()).results;
  return rows.map((r) => r.repo_id);
}

/** Every scoped Team Leader of an organization, by user id, with the repositories they lead. */
export async function leaderScopes(db: D1Database, orgId: number): Promise<Map<number, number[]>> {
  const scopedUsers = (await db.prepare("SELECT user_id FROM memberships WHERE org_id = ? AND repo_scope = 1").bind(orgId).all<{ user_id: number }>()).results;
  const out = new Map<number, number[]>(scopedUsers.map((u) => [u.user_id, []]));
  const rows = (await db.prepare("SELECT user_id, repo_id FROM leader_repos WHERE org_id = ? ORDER BY repo_id").bind(orgId).all<{ user_id: number; repo_id: number }>()).results;
  for (const r of rows) if (out.has(r.user_id)) out.get(r.user_id)!.push(r.repo_id);
  return out;
}

/**
 * Set the repositories someone leads: null for all. Only repositories of the organization are kept, so a form cannot
 * name another one's; a list with none of them changes nothing. Returns what is stored now.
 */
export async function setLeaderRepos(db: D1Database, orgId: number, userId: number, repoIds: number[] | null): Promise<number[] | null> {
  const wanted = [...new Set(repoIds ?? [])].filter((n) => Number.isSafeInteger(n) && n > 0).slice(0, MAX_LEADER_REPOS);
  const own = wanted.length
    ? new Set((await db.prepare(`SELECT id FROM repos WHERE org_id = ? AND id IN (${wanted.map(() => "?").join(",")})`).bind(orgId, ...wanted).all<{ id: number }>()).results.map((r) => r.id))
    : new Set<number>();
  const keep = wanted.filter((n) => own.has(n));
  // A list with nothing of this organization in it changes nothing, rather than leading every repository.
  if (repoIds !== null && !keep.length) return leaderRepos(db, orgId, userId);
  await db.batch([
    db.prepare("DELETE FROM leader_repos WHERE org_id = ? AND user_id = ?").bind(orgId, userId),
    ...keep.map((repoId) => db.prepare("INSERT INTO leader_repos (org_id, user_id, repo_id) VALUES (?, ?, ?)").bind(orgId, userId, repoId)),
    db.prepare("UPDATE memberships SET repo_scope = ? WHERE org_id = ? AND user_id = ?").bind(keep.length ? 1 : 0, orgId, userId),
  ]);
  return keep.length ? keep.sort((a, b) => a - b) : null;
}

/** A role as it holds in one repository: a Team Leader outside their repositories is a Member there. */
export async function roleInRepo(db: D1Database, role: Role | null, orgId: number, userId: number, repoId: number): Promise<Role | null> {
  if (role !== "team_leader") return role;
  const repos = await leaderRepos(db, orgId, userId);
  return repos === null || repos.includes(repoId) ? role : "member";
}

/** The role on record of a GitHub user in one repository, while their membership is active. */
export async function repoRoleByGithubUser(db: D1Database, githubUserId: number, orgId: number, repoId: number): Promise<Role | null> {
  const r = await db
    .prepare("SELECT m.role, u.id AS user_id FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.github_id = ? AND m.org_id = ? AND m.state = 'active'")
    .bind(githubUserId, orgId)
    .first<{ role: Role; user_id: number }>();
  return r ? roleInRepo(db, r.role, orgId, r.user_id, repoId) : null;
}
