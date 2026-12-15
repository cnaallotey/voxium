import type { DetectedAgent } from "./coding-agents";
import type { D1Database } from "./d1";
import { MAX_SNAPSHOTS, type SnapshotRow } from "./store";

export interface BitbucketRepoRow {
  id: number;
  org_id: number;
  workspace: string;
  repo_uuid: string;
  full_name: string;
  default_branch: string;
  is_private: number;
  token_enc: string;
  hook_uuid: string | null;
  hook_secret_enc: string;
  advisory_enabled: number;
  last_snapshot_at: string | null;
  /** 1 once the webhook reports pushes. */
  push_hook: number;
  created_at: string;
}

export interface BitbucketCheckRow {
  id: number;
  pr_id: number;
  head_sha: string;
  target_branch: string;
  state: string;
  description: string;
  summary_json: string;
  created_at: string;
}

export const getBitbucketRepo = (db: D1Database, id: number) => db.prepare("SELECT * FROM bitbucket_repos WHERE id = ?").bind(id).first<BitbucketRepoRow>();

export async function listBitbucketRepos(db: D1Database, orgId: number): Promise<BitbucketRepoRow[]> {
  return (await db.prepare("SELECT * FROM bitbucket_repos WHERE org_id = ? ORDER BY full_name").bind(orgId).all<BitbucketRepoRow>()).results;
}

/** Add a repository, or null when it is connected already, to this organization or another. */
export async function insertBitbucketRepo(
  db: D1Database,
  r: { org_id: number; workspace: string; repo_uuid: string; full_name: string; default_branch: string; is_private: boolean; token_enc: string; hook_secret_enc: string; connected_by: number },
): Promise<number | null> {
  const row = await db
    .prepare(
      `INSERT INTO bitbucket_repos (org_id, workspace, repo_uuid, full_name, default_branch, is_private, token_enc, hook_secret_enc, connected_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (repo_uuid) DO NOTHING RETURNING id`,
    )
    .bind(r.org_id, r.workspace, r.repo_uuid, r.full_name, r.default_branch, r.is_private ? 1 : 0, r.token_enc, r.hook_secret_enc, r.connected_by)
    .first<{ id: number }>();
  return row?.id ?? null;
}

/** Keep a webhook Voxium just made, or brought up to date: either way it reports pushes. */
export const setBitbucketHook = (db: D1Database, id: number, hookUuid: string) => db.prepare("UPDATE bitbucket_repos SET hook_uuid = ?, push_hook = 1 WHERE id = ?").bind(hookUuid, id).run();
export const setBitbucketAdvisory = (db: D1Database, id: number, on: boolean) => db.prepare("UPDATE bitbucket_repos SET advisory_enabled = ? WHERE id = ?").bind(on ? 1 : 0, id).run();
/** Keep the name and main branch as Bitbucket has them now: both can change there after the repository was connected. */
export const setBitbucketNames = (db: D1Database, id: number, fullName: string, branch: string) =>
  db.prepare("UPDATE bitbucket_repos SET full_name = ?, default_branch = ? WHERE id = ?").bind(fullName, branch, id).run();
export const deleteBitbucketRepo = (db: D1Database, id: number) => db.prepare("DELETE FROM bitbucket_repos WHERE id = ?").bind(id).run();

export async function saveBitbucketCheck(db: D1Database, c: { bb_repo_id: number; pr_id: number; head_sha: string; target_branch: string; state: string; description: string; summary_json: string; agent: DetectedAgent }): Promise<void> {
  await db
    .prepare("INSERT INTO bitbucket_checks (bb_repo_id, pr_id, head_sha, target_branch, state, description, summary_json, agent, agent_signal) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(c.bb_repo_id, c.pr_id, c.head_sha, c.target_branch, c.state, c.description, c.summary_json, c.agent.agent, c.agent.signal)
    .run();
  // The newest 500 checks of a repository.
  await db.prepare("DELETE FROM bitbucket_checks WHERE bb_repo_id = ? AND id NOT IN (SELECT id FROM bitbucket_checks WHERE bb_repo_id = ? ORDER BY id DESC LIMIT 500)").bind(c.bb_repo_id, c.bb_repo_id).run();
}

export async function listBitbucketChecks(db: D1Database, repoId: number, limit = 30): Promise<BitbucketCheckRow[]> {
  return (await db.prepare("SELECT * FROM bitbucket_checks WHERE bb_repo_id = ? ORDER BY id DESC LIMIT ?").bind(repoId, limit).all<BitbucketCheckRow>()).results;
}

/** Whether this commit of the pull request was checked into this branch already: an edit of its title changes nothing. */
export async function checkedAlready(db: D1Database, repoId: number, prId: number, head: string, target: string): Promise<boolean> {
  const row = await db
    .prepare("SELECT head_sha FROM bitbucket_checks WHERE bb_repo_id = ? AND pr_id = ? AND target_branch = ? ORDER BY id DESC LIMIT 1")
    .bind(repoId, prId, target)
    .first<{ head_sha: string }>();
  return !!row && row.head_sha.startsWith(head);
}

export const getBitbucketComment = (db: D1Database, repoId: number, prId: number, kind: string) =>
  db.prepare("SELECT comment_id FROM bitbucket_comments WHERE bb_repo_id = ? AND pr_id = ? AND kind = ?").bind(repoId, prId, kind).first<{ comment_id: number }>();

export const setBitbucketComment = (db: D1Database, repoId: number, prId: number, kind: string, commentId: number) =>
  db
    .prepare("INSERT INTO bitbucket_comments (bb_repo_id, pr_id, kind, comment_id) VALUES (?, ?, ?, ?) ON CONFLICT (bb_repo_id, pr_id, kind) DO UPDATE SET comment_id = excluded.comment_id")
    .bind(repoId, prId, kind, commentId)
    .run();

export async function recordBitbucketApproval(db: D1Database, a: { bb_repo_id: number; pr_id: number; head_sha: string; user_uuid: string; username: string }): Promise<void> {
  await db
    .prepare("INSERT INTO bitbucket_approvals (bb_repo_id, pr_id, head_sha, user_uuid, username) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
    .bind(a.bb_repo_id, a.pr_id, a.head_sha, a.user_uuid, a.username)
    .run();
}

export const removeBitbucketApproval = (db: D1Database, repoId: number, prId: number, userUuid: string) =>
  db.prepare("DELETE FROM bitbucket_approvals WHERE bb_repo_id = ? AND pr_id = ? AND user_uuid = ?").bind(repoId, prId, userUuid).run();

/** Approvals older than this are dropped by the daily run; a pull request open longer is approved again. */
export const BITBUCKET_APPROVAL_DAYS = 90;
export const pruneBitbucketApprovals = (db: D1Database) =>
  db.prepare(`DELETE FROM bitbucket_approvals WHERE created_at < datetime('now', '-${BITBUCKET_APPROVAL_DAYS} days')`).run();

/** The approvals given at this commit. The webhook names it by a short hash, which the full one starts with. */
export async function bitbucketApprovals(db: D1Database, repoId: number, prId: number, sha: string): Promise<Array<{ user_uuid: string; username: string }>> {
  const rows = (
    await db
      .prepare("SELECT head_sha, user_uuid, username FROM bitbucket_approvals WHERE bb_repo_id = ? AND pr_id = ? ORDER BY created_at")
      .bind(repoId, prId)
      .all<{ head_sha: string; user_uuid: string; username: string }>()
  ).results;
  return rows.filter((r) => r.head_sha.length >= 7 && sha.startsWith(r.head_sha)).map(({ user_uuid, username }) => ({ user_uuid, username }));
}

/** Take the right to analyse the main branch, at most once a minute a repository. */
export async function claimBitbucketSnapshot(db: D1Database, repoId: number): Promise<boolean> {
  const row = await db
    .prepare(
      `UPDATE bitbucket_repos SET last_snapshot_at = datetime('now')
       WHERE id = ? AND (last_snapshot_at IS NULL OR last_snapshot_at < datetime('now', '-1 minute')) RETURNING id`,
    )
    .bind(repoId)
    .first();
  return row !== null;
}

/** Save an analysis of the main branch, and keep as many as a GitHub repository does. The same commit twice is one: the first stays. */
export async function saveBitbucketSnapshot(db: D1Database, repoId: number, s: Omit<SnapshotRow, "id" | "repo_id">): Promise<void> {
  await db
    .prepare(
      `INSERT INTO bitbucket_snapshots (bb_repo_id, commit_sha, complete, new_count, baseline_count, excepted_count, warn_count, snapshot_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (bb_repo_id, commit_sha) DO NOTHING`,
    )
    .bind(repoId, s.commit_sha, s.complete, s.new_count, s.baseline_count, s.excepted_count, s.warn_count, s.snapshot_json, s.created_at)
    .run();
  await db
    .prepare("DELETE FROM bitbucket_snapshots WHERE bb_repo_id = ? AND id NOT IN (SELECT id FROM bitbucket_snapshots WHERE bb_repo_id = ? ORDER BY id DESC LIMIT ?)")
    .bind(repoId, repoId, MAX_SNAPSHOTS)
    .run();
}

/** Claim the one advisory review of a commit, within the repository's daily cap. */
export async function claimBitbucketReview(db: D1Database, repoId: number, sha: string, perDay: number): Promise<boolean> {
  const row = await db
    .prepare(
      `INSERT INTO bitbucket_advisory_runs (bb_repo_id, head_sha) SELECT ?, ?
       WHERE (SELECT COUNT(*) FROM bitbucket_advisory_runs WHERE bb_repo_id = ? AND created_at > datetime('now', '-1 day')) < ?
       ON CONFLICT DO NOTHING RETURNING head_sha`,
    )
    .bind(repoId, sha, repoId, perDay)
    .first();
  return row !== null;
}
