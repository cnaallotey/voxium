import type { D1Database } from "./d1";
import { hashToken } from "./api-tokens";
import { safeEqual } from "./crypto";
import type { DetectedAgent } from "./coding-agents";

export interface GitlabProjectRow {
  id: number;
  org_id: number;
  host: string;
  project_id: number;
  path: string;
  default_branch: string;
  token_enc: string;
  hook_id: number | null;
  hook_secret_hash: string;
  advisory_enabled: number;
  last_snapshot_at: string | null;
  created_at: string;
}

export interface GitlabCheckRow {
  id: number;
  mr_iid: number;
  head_sha: string;
  target_branch: string;
  state: string;
  description: string;
  summary_json: string;
  created_at: string;
}

export const getGitlabProject = (db: D1Database, id: number) => db.prepare("SELECT * FROM gitlab_projects WHERE id = ?").bind(id).first<GitlabProjectRow>();

export async function listGitlabProjects(db: D1Database, orgId: number): Promise<GitlabProjectRow[]> {
  return (await db.prepare("SELECT * FROM gitlab_projects WHERE org_id = ? ORDER BY path").bind(orgId).all<GitlabProjectRow>()).results;
}

/** Add a project, or null when it is connected already. */
export async function insertGitlabProject(
  db: D1Database,
  p: { org_id: number; host: string; project_id: number; path: string; default_branch: string; token_enc: string; hook_secret_hash: string; connected_by: number; is_private?: boolean },
): Promise<number | null> {
  const row = await db
    .prepare(
      `INSERT INTO gitlab_projects (org_id, host, project_id, path, default_branch, token_enc, hook_secret_hash, connected_by, is_private)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (host, project_id) DO NOTHING RETURNING id`,
    )
    .bind(p.org_id, p.host, p.project_id, p.path, p.default_branch, p.token_enc, p.hook_secret_hash, p.connected_by, p.is_private === false ? 0 : 1)
    .first<{ id: number }>();
  return row?.id ?? null;
}

export const setGitlabHook = (db: D1Database, id: number, hookId: number) => db.prepare("UPDATE gitlab_projects SET hook_id = ? WHERE id = ?").bind(hookId, id).run();
/** Keep the default branch as GitLab has it now: it can be changed there at any time after the project was connected. */
export const setGitlabDefaultBranch = (db: D1Database, id: number, branch: string) =>
  db.prepare("UPDATE gitlab_projects SET default_branch = ? WHERE id = ? AND default_branch != ?").bind(branch, id, branch).run();
/** Replace a sealed token, unless it was changed meanwhile. */
export const setGitlabToken = (db: D1Database, id: number, was: string, now: string) =>
  db.prepare("UPDATE gitlab_projects SET token_enc = ? WHERE id = ? AND token_enc = ?").bind(now, id, was).run();
export const setGitlabAdvisory = (db: D1Database, id: number, on: boolean) => db.prepare("UPDATE gitlab_projects SET advisory_enabled = ? WHERE id = ?").bind(on ? 1 : 0, id).run();
export const deleteGitlabProject = (db: D1Database, id: number) => db.prepare("DELETE FROM gitlab_projects WHERE id = ?").bind(id).run();

/** Whether a webhook's X-Gitlab-Token is the project's secret. Compared as hashes, in constant time. */
export async function hookSecretMatches(project: GitlabProjectRow, given: string | null): Promise<boolean> {
  if (!given || given.length > 200) return false;
  return safeEqual(await hashToken(given), project.hook_secret_hash);
}

export async function saveGitlabCheck(db: D1Database, c: { gl_project_id: number; mr_iid: number; head_sha: string; target_branch: string; state: string; description: string; summary_json: string; agent: DetectedAgent }): Promise<void> {
  await db
    .prepare("INSERT INTO gitlab_checks (gl_project_id, mr_iid, head_sha, target_branch, state, description, summary_json, agent, agent_signal) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(c.gl_project_id, c.mr_iid, c.head_sha, c.target_branch, c.state, c.description, c.summary_json, c.agent.agent, c.agent.signal)
    .run();
  // The newest 500 checks of a project.
  await db.prepare("DELETE FROM gitlab_checks WHERE gl_project_id = ? AND id NOT IN (SELECT id FROM gitlab_checks WHERE gl_project_id = ? ORDER BY id DESC LIMIT 500)").bind(c.gl_project_id, c.gl_project_id).run();
}

export async function listGitlabChecks(db: D1Database, projectId: number, limit = 30): Promise<GitlabCheckRow[]> {
  return (await db.prepare("SELECT * FROM gitlab_checks WHERE gl_project_id = ? ORDER BY id DESC LIMIT ?").bind(projectId, limit).all<GitlabCheckRow>()).results;
}

export interface GitlabSnapshotRow {
  commit_sha: string;
  complete: number;
  new_count: number;
  baseline_count: number;
  excepted_count: number;
  warn_count: number;
  snapshot_json: string;
  created_at: string;
}

export async function saveGitlabSnapshot(db: D1Database, projectId: number, s: Omit<GitlabSnapshotRow, "created_at">): Promise<void> {
  await db
    .prepare("INSERT INTO gitlab_snapshots (gl_project_id, commit_sha, complete, new_count, baseline_count, excepted_count, warn_count, snapshot_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(projectId, s.commit_sha, s.complete, s.new_count, s.baseline_count, s.excepted_count, s.warn_count, s.snapshot_json)
    .run();
  await db.prepare("DELETE FROM gitlab_snapshots WHERE gl_project_id = ? AND id NOT IN (SELECT id FROM gitlab_snapshots WHERE gl_project_id = ? ORDER BY id DESC LIMIT 100)").bind(projectId, projectId).run();
}

/** The newest snapshot, or the newest complete one: what an incomplete one counts is not all there is. */
export const latestGitlabSnapshot = (db: D1Database, projectId: number, complete = false) =>
  db.prepare(`SELECT * FROM gitlab_snapshots WHERE gl_project_id = ?${complete ? " AND complete = 1" : ""} ORDER BY id DESC LIMIT 1`).bind(projectId).first<GitlabSnapshotRow>();

/** Take the right to analyse the default branch, at most once a minute a project. */
export async function claimGitlabSnapshot(db: D1Database, projectId: number): Promise<boolean> {
  const row = await db
    .prepare(
      `UPDATE gitlab_projects SET last_snapshot_at = datetime('now')
       WHERE id = ? AND (last_snapshot_at IS NULL OR last_snapshot_at < datetime('now', '-1 minute')) RETURNING id`,
    )
    .bind(projectId)
    .first();
  return row !== null;
}

export const getGitlabNote = (db: D1Database, projectId: number, iid: number, kind: string) =>
  db.prepare("SELECT note_id FROM gitlab_notes WHERE gl_project_id = ? AND mr_iid = ? AND kind = ?").bind(projectId, iid, kind).first<{ note_id: number }>();

export const setGitlabNote = (db: D1Database, projectId: number, iid: number, kind: string, noteId: number) =>
  db
    .prepare("INSERT INTO gitlab_notes (gl_project_id, mr_iid, kind, note_id) VALUES (?, ?, ?, ?) ON CONFLICT (gl_project_id, mr_iid, kind) DO UPDATE SET note_id = excluded.note_id")
    .bind(projectId, iid, kind, noteId)
    .run();

export async function recordGitlabApproval(db: D1Database, a: { gl_project_id: number; mr_iid: number; head_sha: string; user_id: number; username: string }): Promise<void> {
  await db
    .prepare("INSERT INTO gitlab_approvals (gl_project_id, mr_iid, head_sha, user_id, username) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
    .bind(a.gl_project_id, a.mr_iid, a.head_sha, a.user_id, a.username)
    .run();
}

export const removeGitlabApproval = (db: D1Database, projectId: number, iid: number, userId: number) =>
  db.prepare("DELETE FROM gitlab_approvals WHERE gl_project_id = ? AND mr_iid = ? AND user_id = ?").bind(projectId, iid, userId).run();

/** Approvals older than this are dropped by the daily run; a merge request open longer is approved again. */
export const GITLAB_APPROVAL_DAYS = 90;
export const pruneGitlabApprovals = (db: D1Database) =>
  db.prepare(`DELETE FROM gitlab_approvals WHERE created_at < datetime('now', '-${GITLAB_APPROVAL_DAYS} days')`).run();

export async function gitlabApprovals(db: D1Database, projectId: number, iid: number, sha: string): Promise<Array<{ user_id: number; username: string }>> {
  return (
    await db.prepare("SELECT user_id, username FROM gitlab_approvals WHERE gl_project_id = ? AND mr_iid = ? AND head_sha = ? ORDER BY created_at").bind(projectId, iid, sha).all<{ user_id: number; username: string }>()
  ).results;
}

export async function claimGitlabReview(db: D1Database, projectId: number, sha: string, perDay: number): Promise<boolean> {
  const row = await db
    .prepare(
      `INSERT INTO gitlab_advisory_runs (gl_project_id, head_sha) SELECT ?, ?
       WHERE (SELECT COUNT(*) FROM gitlab_advisory_runs WHERE gl_project_id = ? AND created_at > datetime('now', '-1 day')) < ?
       ON CONFLICT DO NOTHING RETURNING head_sha`,
    )
    .bind(projectId, sha, projectId, perDay)
    .first();
  return row !== null;
}
