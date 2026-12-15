import type { D1Database } from "./d1";
import type { SnapshotCounts, SnapshotRow } from "./store";

/**
 * The analyses of main branches on GitLab and Bitbucket, read the way store.ts reads those of GitHub repositories, so
 * that the Trend and Map pages and the insights show every host alike. `repo_id` is Voxium's own id of the GitLab
 * project or Bitbucket repository.
 */

export type Host = "gitlab" | "bitbucket";

/** Names of tables and columns, which cannot be bound. Only these constants ever go into a query. */
export const HOST_TABLES = {
  gitlab: { snapshots: "gitlab_snapshots", checks: "gitlab_checks", owner: "gl_project_id", number: "mr_iid" },
  bitbucket: { snapshots: "bitbucket_snapshots", checks: "bitbucket_checks", owner: "bb_repo_id", number: "pr_id" },
} as const;

const COUNTS = "commit_sha, complete, new_count, baseline_count, excepted_count, warn_count, created_at";

/** The counts of a main branch's analyses, oldest first, without their contents. */
export async function listHostSnapshots(db: D1Database, host: Host, id: number, limit = 400): Promise<SnapshotCounts[]> {
  const t = HOST_TABLES[host];
  const rows = (
    await db.prepare(`SELECT id, ${t.owner} AS repo_id, ${COUNTS} FROM ${t.snapshots} WHERE ${t.owner} = ? ORDER BY created_at DESC, id DESC LIMIT ?`).bind(id, limit).all<SnapshotCounts>()
  ).results;
  return rows.reverse();
}

/** The newest analysis that has contents, and the newest complete one, each read whole. */
export async function newestHostSnapshots(db: D1Database, host: Host, id: number): Promise<{ any: SnapshotRow | null; complete: SnapshotRow | null }> {
  const t = HOST_TABLES[host];
  const newest = (complete: boolean) =>
    db
      .prepare(`SELECT id, ${t.owner} AS repo_id, ${COUNTS}, snapshot_json FROM ${t.snapshots} WHERE ${t.owner} = ? AND snapshot_json != 'null'${complete ? " AND complete = 1" : ""} ORDER BY created_at DESC, id DESC LIMIT 1`)
      .bind(id)
      .first<SnapshotRow>();
  return { any: await newest(false), complete: await newest(true) };
}

/** The newest complete analysis of each of these, in one query. Ids go in as one JSON array, for D1's limit on parameters. */
export async function newestCompleteByRepo(db: D1Database, host: Host, ids: number[]): Promise<Map<number, SnapshotRow>> {
  if (!ids.length) return new Map();
  const t = HOST_TABLES[host];
  const rows = (
    await db
      .prepare(
        `SELECT * FROM (SELECT id, ${t.owner} AS repo_id, ${COUNTS}, snapshot_json, ROW_NUMBER() OVER (PARTITION BY ${t.owner} ORDER BY created_at DESC, id DESC) AS rn
         FROM ${t.snapshots} WHERE complete = 1 AND snapshot_json != 'null' AND ${t.owner} IN (SELECT value FROM json_each(?))) WHERE rn = 1`,
      )
      .bind(JSON.stringify(ids))
      .all<SnapshotRow>()
  ).results;
  return new Map(rows.map((r) => [r.repo_id, r]));
}
