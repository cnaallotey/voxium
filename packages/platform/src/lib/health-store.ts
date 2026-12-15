import type { Snapshot } from "@voxium/core";
import type { D1Database } from "./d1";
import { FORMULA_VERSION, healthOf, type Health, type HealthFacts, type OrgPart } from "./health";

/** The health score from the stored snapshots of default branches: what the formula is given, and what it gave before. */

const day = (d: Date) => d.toISOString().slice(0, 10);
const sql = (d: Date) => d.toISOString().replace("T", " ").slice(0, 19);
const ago = (d: Date, days: number) => sql(new Date(d.getTime() - days * 86_400_000));

/** A rise in issues is measured against the newest check from this long ago, or the oldest one that is a week old. */
const RISE_DAYS = 28;
const WEEK_DAYS = 7;
/** A run that started this long ago and has not ended will not end any more. */
const RUN_MINUTES = 5;

type Found = Pick<Snapshot, "totals" | "rules" | "exceptions" | "overrides" | "truncated">;

/** What the formula takes from a snapshot, as of a day: an exception may have run out since the snapshot was taken. */
export function factsOf(s: Found, counts: { new: number; baseline: number; warn: number; unread: number | null; rise: number | null }, today: string): HealthFacts {
  const of = (type: string) => {
    const rules = s.rules.filter((r) => r.type === type);
    const sum = (k: "new" | "baseline" | "warn") => rules.reduce((n, r) => n + r[k], 0);
    return { fresh: sum("new"), known: sum("baseline"), warnings: sum("warn") };
  };
  const cycles = of("no_cycles");
  const opaque = of("no_opaque_imports");
  const all = (c: typeof cycles) => c.fresh + c.known + c.warnings;
  // Each violation counts once: a cycle and an opaque import only under their own names.
  const rest = (total: number, k: keyof typeof cycles) => Math.max(0, total - cycles[k] - opaque[k]);
  return {
    files: s.totals.files ?? 0,
    modules: s.totals.modules ?? 0,
    fresh: rest(counts.new, "fresh"),
    known: rest(counts.baseline, "known"),
    warnings: rest(counts.warn, "warnings"),
    cycles: all(cycles),
    opaque: all(opaque),
    unread: counts.unread,
    expired: [...s.exceptions, ...s.overrides].filter((e) => typeof e.expires === "string" && e.expires < today).length,
    rise: counts.rise,
    // An advisory rule is judged by a model on pull requests, never by a check of the branch.
    // A snapshot cut to its totals had rules, or it would have been small.
    rules: s.rules.length || !s.truncated ? s.rules.filter((r) => r.type !== "advisory").length : 1,
  };
}

/** How many more new and known issues there are now than in the complete check from about four weeks before, or null. */
export async function riseBefore(db: D1Database, repoId: number, now: Date, issues: number): Promise<number | null> {
  const month = ago(now, RISE_DAYS);
  const row = await db
    .prepare(
      `SELECT new_count + baseline_count AS n FROM snapshots WHERE repo_id = ? AND complete = 1 AND created_at <= ?
       ORDER BY created_at <= ? DESC, CASE WHEN created_at <= ? THEN created_at END DESC, created_at LIMIT 1`,
    )
    .bind(repoId, ago(now, WEEK_DAYS), month, month)
    .first<{ n: number }>();
  return row ? issues - row.n : null;
}

export interface RepoHealth {
  health: Health;
  /** When the check it comes from started, or null without one. */
  at: string | null;
  /** The score that stood a week ago, by the same formula, or null when there is none to compare with. */
  before: number | null;
  /** The change since then, or null when either is missing. */
  change: number | null;
}

interface Row {
  id: number;
  status: string;
  unfinished_since: string | null;
  created_at: string | null;
  complete: number;
  new_count: number;
  baseline_count: number;
  warn_count: number;
  unchecked_count: number | null;
  rise_count: number | null;
  totals: string | null;
  rules: string | null;
  exceptions: string | null;
  overrides: string | null;
  truncated: number | null;
  before: number | null;
}

const parse = <T,>(text: string | null, or: T): T => {
  try {
    return text ? (JSON.parse(text) as T) : or;
  } catch {
    return or;
  }
};

function healthOfRow(r: Row, now: Date): Health {
  if (r.status !== "active") return { ok: false, why: "not_set_up" };
  // It counts only when it is the last word: a run that ended later clears it.
  if (r.unfinished_since && r.unfinished_since <= sql(new Date(now.getTime() - RUN_MINUTES * 60_000))) return { ok: false, why: "failed" };
  if (!r.created_at) return { ok: false, why: "no_check" };
  // Nothing but that GitHub could not list the branch.
  if (!r.totals) return { ok: false, why: "failed" };
  const found: Found = { totals: parse(r.totals, {} as Found["totals"]), rules: parse(r.rules, []), exceptions: parse(r.exceptions, []), overrides: parse(r.overrides, []), truncated: r.truncated === 1 };
  return healthOf(
    factsOf(found, { new: r.new_count, baseline: r.baseline_count, warn: r.warn_count, unread: r.complete === 1 ? 0 : r.unchecked_count, rise: r.rise_count }, day(now)),
  );
}

/**
 * The health of repositories from the newest check of each, complete or not: an older number would pass for today's. One
 * query for any number of them, with the ids bound as one JSON array, as D1 takes at most 100 bound parameters. Who may
 * see them is the caller's to decide.
 */
export async function repoHealth(db: D1Database, repoIds: number[], now = new Date()): Promise<Map<number, RepoHealth>> {
  if (!repoIds.length) return new Map();
  const rows = (
    await db
      .prepare(
        `SELECT r.id, r.status, u.unfinished_since, s.created_at, s.complete, s.new_count, s.baseline_count, s.warn_count, s.unchecked_count, s.rise_count,
                json_extract(s.snapshot_json, '$.totals') AS totals, json_extract(s.snapshot_json, '$.rules') AS rules,
                json_extract(s.snapshot_json, '$.exceptions') AS exceptions, json_extract(s.snapshot_json, '$.overrides') AS overrides,
                json_extract(s.snapshot_json, '$.truncated') AS truncated,
                (SELECT w.score FROM snapshots w WHERE w.repo_id = r.id AND w.created_at <= ? AND w.score IS NOT NULL AND w.score_version = ?
                 ORDER BY w.created_at DESC, w.id DESC LIMIT 1) AS before
         FROM repos r LEFT JOIN snapshot_runs u ON u.repo_id = r.id
         LEFT JOIN snapshots s ON s.id = (SELECT n.id FROM snapshots n WHERE n.repo_id = r.id ORDER BY n.created_at DESC, n.id DESC LIMIT 1)
         WHERE r.id IN (SELECT value FROM json_each(?))`,
      )
      .bind(ago(now, WEEK_DAYS), FORMULA_VERSION, JSON.stringify(repoIds))
      .all<Row>()
  ).results;
  return new Map(
    rows.map((r) => {
      const health = healthOfRow(r, now);
      return [r.id, { health, at: r.created_at, before: r.before, change: health.ok && r.before !== null ? health.score - r.before : null }];
    }),
  );
}

/** What a repository adds to a score of several. */
export const orgPart = (h: RepoHealth | undefined): OrgPart => ({
  files: h?.health.ok ? h.health.files : 0,
  score: h?.health.ok ? h.health.score : null,
  before: h?.before ?? null,
});

export interface ScoreHistory {
  days: string[];
  values: number[];
  /** Scores of an earlier formula were left out: they cannot be compared. */
  older: boolean;
}

/**
 * Stored scores as one value a day, each day the newest so far, from the first to today, for at most the last 90 days.
 * Only scores of today's formula. Null with fewer than two of them.
 */
export function scoreHistory(rows: Array<{ created_at: string; score?: number | null; score_version?: number | null }>, now = new Date(), most = 90): ScoreHistory | null {
  const scored = rows.filter((r) => typeof r.score === "number");
  const same = scored.filter((r) => r.score_version === FORMULA_VERSION);
  if (same.length < 2) return null;
  const first = new Date(`${same[0].created_at.slice(0, 10)}T00:00:00Z`);
  const today = new Date(`${day(now)}T00:00:00Z`);
  const count = Math.min(most, Math.round((today.getTime() - first.getTime()) / 86_400_000) + 1);
  const days = Array.from({ length: Math.max(1, count) }, (_, i) => day(new Date(today.getTime() - (Math.max(1, count) - 1 - i) * 86_400_000)));
  let i = 0;
  let last = same[0].score!;
  const values = days.map((d) => {
    while (i < same.length && same[i].created_at.slice(0, 10) <= d) last = same[i++].score!;
    return last;
  });
  return days.length < 2 ? null : { days, values, older: same.length < scored.length };
}
