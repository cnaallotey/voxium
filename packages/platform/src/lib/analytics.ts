import type { Snapshot } from "@voxium/core";
import type { D1Database } from "./d1";
import { listBitbucketRepos } from "./bitbucket-store";
import { listGitlabProjects } from "./gitlab-store";
import { HOST_TABLES, newestCompleteByRepo, type Host } from "./host-snapshots";
import { snapshotData } from "./snapshot-view";
import type { Who } from "./session-access";
import { listReposForUser, type SnapshotRow } from "./store";

/**
 * An organization's analytics, from what Voxium keeps already: snapshots of default branches, checks of pull and merge
 * requests, proposals and agent sessions. Only the repositories the person can open count, as on the overview, and
 * the organization's GitLab projects and Bitbucket repositories, only when the caller confirmed with GitHub that the person is one of the
 * organization's people (openMemberOrg), never from the role on record: an outside collaborator does not see them.
 * Nothing is added up from what they cannot see.
 *
 * Ids are bound as one JSON array read with json_each, never as one parameter each: D1 takes at most 100 bound
 * parameters a query, which an organization with more repositories than that would exceed.
 */

export const TREND_DAYS = 90;
export const CHECK_WEEKS = 12;
const TOP = 8;

export interface Analytics {
  sources: number;
  now: { debt: number; fresh: number; excepted: number; warn: number };
  /** Accepted debt and new violations on default branches, summed, one point a day, oldest first. */
  trend: Array<{ day: string; debt: number; fresh: number }>;
  /** Checks of pull and merge requests a week, oldest first. */
  weeks: Array<{ week: string; passed: number; failed: number }>;
  passRate30: number | null;
  checks30: number;
  rules: Array<{ id: string; violations: number; sources: number }>;
  modules: Array<{ name: string; debt: number }>;
  bySource: Array<{ name: string; href: string; debt: number; fresh: number }>;
  proposals: { pending: number; open: number; merged: number; rejected: number };
  agents: { sessions: number; checked: number };
  expiring: number;
}

const day = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
/** The Monday that starts a day's week, as "YYYY-MM-DD". */
export function weekOf(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  return day(addDays(d, -dow));
}

interface Point {
  at: string;
  debt: number;
  fresh: number;
}

/** A value a day from points in time: each day takes the newest point at or before its end, or none before the first. */
export function carryForward(points: Point[], days: string[]): Array<Point | null> {
  const sorted = [...points].sort((a, b) => (a.at < b.at ? -1 : 1));
  let i = 0;
  let last: Point | null = null;
  return days.map((d) => {
    while (i < sorted.length && sorted[i].at.slice(0, 10) <= d) last = sorted[i++];
    return last;
  });
}

export async function orgAnalytics(db: D1Database, who: Who, orgId: number, now = new Date(), opts: { hosts?: boolean } = {}): Promise<Analytics> {
  const repos = (await listReposForUser(db, who, orgId)).filter((r) => r.status === "active");
  const hosts: Array<{ host: Host; sources: Array<{ id: number; name: string }> }> = opts.hosts
    ? [
        { host: "gitlab" as const, sources: (await listGitlabProjects(db, orgId)).map((p) => ({ id: p.id, name: p.path })) },
        { host: "bitbucket" as const, sources: (await listBitbucketRepos(db, orgId)).map((r) => ({ id: r.id, name: r.full_name })) },
      ].filter((h) => h.sources.length)
    : [];
  const ids = repos.map((r) => r.id);
  const marks = "SELECT value FROM json_each(?)";
  const idList = JSON.stringify(ids);
  const since = (n: number) => day(addDays(now, -n));
  const days = Array.from({ length: TREND_DAYS }, (_, i) => day(addDays(now, i - TREND_DAYS + 1)));

  // ---- Default branches: the trend, and the newest complete snapshot of each ----
  const series: Array<Array<Point | null>> = [];
  const latest: Array<{ name: string; href: string; data: Snapshot | null; debt: number; fresh: number; excepted: number; warn: number }> = [];
  if (ids.length) {
    const rows = (
      await db
        .prepare(`SELECT repo_id, created_at, new_count, baseline_count FROM snapshots WHERE complete = 1 AND repo_id IN (${marks}) AND created_at >= ? ORDER BY created_at`)
        .bind(idList, `${since(TREND_DAYS + 30)} 00:00:00`)
        .all<{ repo_id: number; created_at: string; new_count: number; baseline_count: number }>()
    ).results;
    for (const r of repos) series.push(carryForward(rows.filter((x) => x.repo_id === r.id).map((x) => ({ at: x.created_at, debt: x.baseline_count, fresh: x.new_count })), days));
  }
  for (const { host, sources } of hosts) {
    const t = HOST_TABLES[host];
    const rows = (
      await db
        .prepare(`SELECT ${t.owner} AS repo_id, created_at, new_count, baseline_count FROM ${t.snapshots} WHERE complete = 1 AND ${t.owner} IN (${marks}) AND created_at >= ?`)
        .bind(JSON.stringify(sources.map((x) => x.id)), `${since(TREND_DAYS + 30)} 00:00:00`)
        .all<{ repo_id: number; created_at: string; new_count: number; baseline_count: number }>()
    ).results;
    for (const p of sources) series.push(carryForward(rows.filter((x) => x.repo_id === p.id).map((x) => ({ at: x.created_at, debt: x.baseline_count, fresh: x.new_count })), days));
  }
  const trend = days.map((d, i) => ({ day: d, debt: series.reduce((n, s) => n + (s[i]?.debt ?? 0), 0), fresh: series.reduce((n, s) => n + (s[i]?.fresh ?? 0), 0) }));

  // The newest complete snapshot of each repository, in one query rather than one a repository.
  const newest = new Map<number, SnapshotRow>();
  if (ids.length) {
    const rows = (
      await db
        .prepare(
          `SELECT * FROM (SELECT s.*, ROW_NUMBER() OVER (PARTITION BY s.repo_id ORDER BY s.created_at DESC, s.id DESC) AS rn
           FROM snapshots s WHERE s.complete = 1 AND s.snapshot_json != 'null' AND s.repo_id IN (${marks})) WHERE rn = 1`,
        )
        .bind(idList)
        .all<SnapshotRow>()
    ).results;
    for (const row of rows) newest.set(row.repo_id, row);
  }
  for (const r of repos) {
    const row = newest.get(r.id);
    if (row) latest.push({ name: r.full_name, href: `/repos/${r.id}/drift`, data: snapshotData(row), debt: row.baseline_count, fresh: row.new_count, excepted: row.excepted_count, warn: row.warn_count });
  }
  for (const { host, sources } of hosts) {
    const rows = await newestCompleteByRepo(db, host, sources.map((x) => x.id));
    for (const p of sources) {
      const row = rows.get(p.id);
      if (row) latest.push({ name: p.name, href: `/${host}/${p.id}`, data: snapshotData(row), debt: row.baseline_count, fresh: row.new_count, excepted: row.excepted_count, warn: row.warn_count });
    }
  }

  const ruleMap = new Map<string, { violations: number; sources: number }>();
  const moduleList: Analytics["modules"] = [];
  for (const l of latest) {
    for (const r of l.data?.rules ?? []) {
      const v = r.new + r.baseline;
      if (!v) continue;
      const m = ruleMap.get(r.id) ?? { violations: 0, sources: 0 };
      ruleMap.set(r.id, { violations: m.violations + v, sources: m.sources + 1 });
    }
    for (const m of l.data?.modules ?? []) if (m.debt) moduleList.push({ name: `${l.name.split("/").pop()}/${m.name}`, debt: m.debt });
  }
  const today = day(now);
  const soon = day(addDays(now, 14));
  const expiring = latest.reduce((n, l) => n + (l.data?.exceptions ?? []).filter((e) => e.expires >= today && e.expires <= soon).length, 0);

  // ---- Checks of pull and merge requests, a week ----
  const weekKeys = Array.from({ length: CHECK_WEEKS }, (_, i) => weekOf(day(addDays(now, (i - CHECK_WEEKS + 1) * 7))));
  const counts = new Map(weekKeys.map((w) => [w, { passed: 0, failed: 0 }]));
  const checks: Array<{ created_at: string; state: string }> = [];
  if (ids.length) {
    checks.push(
      ...(
        await db
          .prepare(`SELECT created_at, json_extract(summary_json, '$.state') AS state FROM analyses WHERE kind = 'pr_check' AND repo_id IN (${marks}) AND created_at >= ?`)
          .bind(idList, `${since(CHECK_WEEKS * 7 + 7)} 00:00:00`)
          .all<{ created_at: string; state: string }>()
      ).results,
    );
  }
  for (const { host, sources } of hosts) {
    const t = HOST_TABLES[host];
    checks.push(
      ...(
        await db
          .prepare(`SELECT created_at, state FROM ${t.checks} WHERE ${t.owner} IN (${marks}) AND created_at >= ?`)
          .bind(JSON.stringify(sources.map((x) => x.id)), `${since(CHECK_WEEKS * 7 + 7)} 00:00:00`)
          .all<{ created_at: string; state: string }>()
      ).results,
    );
  }
  for (const c of checks) {
    const w = counts.get(weekOf(c.created_at));
    if (w) c.state === "success" ? w.passed++ : w.failed++;
  }
  const recent = checks.filter((c) => c.created_at >= `${since(30)} 00:00:00`);
  const passed30 = recent.filter((c) => c.state === "success").length;

  // ---- Proposals and agent sessions ----
  const proposals = { pending: 0, open: 0, merged: 0, rejected: 0 };
  let agents = { sessions: 0, checked: 0 };
  if (ids.length) {
    const ps = (
      await db
        .prepare(`SELECT status, COUNT(*) AS n FROM proposals WHERE repo_id IN (${marks}) AND created_at >= ? GROUP BY status`)
        .bind(idList, `${since(TREND_DAYS)} 00:00:00`)
        .all<{ status: string; n: number }>()
    ).results;
    for (const p of ps) {
      if (p.status === "pending") proposals.pending = p.n;
      if (p.status === "pr_open") proposals.open = p.n;
      if (p.status === "merged") proposals.merged = p.n;
      if (p.status === "rejected") proposals.rejected = p.n;
    }
    const a = await db
      .prepare(`SELECT COUNT(*) AS sessions, COALESCE(SUM(checked), 0) AS checked FROM agent_sessions WHERE repo_id IN (${marks}) AND created_at >= ?`)
      .bind(idList, `${since(30)} 00:00:00`)
      .first<{ sessions: number; checked: number }>();
    agents = { sessions: a?.sessions ?? 0, checked: a?.checked ?? 0 };
  }

  return {
    sources: repos.length + hosts.reduce((n, h) => n + h.sources.length, 0),
    now: latest.reduce((n, l) => ({ debt: n.debt + l.debt, fresh: n.fresh + l.fresh, excepted: n.excepted + l.excepted, warn: n.warn + l.warn }), { debt: 0, fresh: 0, excepted: 0, warn: 0 }),
    trend,
    weeks: weekKeys.map((w) => ({ week: w, ...counts.get(w)! })),
    passRate30: recent.length ? passed30 / recent.length : null,
    checks30: recent.length,
    rules: [...ruleMap].map(([id, v]) => ({ id, ...v })).sort((a, b) => b.violations - a.violations).slice(0, TOP),
    modules: moduleList.sort((a, b) => b.debt - a.debt).slice(0, TOP),
    bySource: latest.map((l) => ({ name: l.name, href: l.href, debt: l.debt, fresh: l.fresh })).sort((a, b) => b.debt + b.fresh - (a.debt + a.fresh)).slice(0, 12),
    proposals,
    agents,
    expiring,
  };
}
