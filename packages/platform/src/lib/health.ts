/**
 * The architecture health score: one number from 0 to 100 that says how well a default branch keeps to its rules.
 * Pure: it knows no database and no page. Everything starts at 100 and loses points for a reason, and each reason has
 * a most it can cost, so that every fix raises the score and no single problem hides the others.
 *
 * Every stored score carries the version of the formula that made it, and is never worked out again. So whoever changes
 * a number below, or what a fact means, raises FORMULA_VERSION: old scores stay as they were, and scores of different
 * versions are never compared. The test "the formula is pinned" fails until that is done.
 */
export const FORMULA_VERSION = 1;

/** What a check of a default branch found. Each violation counts once: a cycle or an opaque import under its own name. */
export interface HealthFacts {
  files: number;
  modules: number;
  /** New violations of blocking rules: they got past the check. */
  fresh: number;
  /** Violations accepted as debt in the baseline. */
  known: number;
  /** Violations of rules that only warn. */
  warnings: number;
  cycles: number;
  opaque: number;
  /** Files that could not be read or parsed. Null when not even their number is known. */
  unread: number | null;
  /** Exceptions and overrides that have run out. */
  expired: number;
  /** How many more new and known issues there are than four weeks before. Null without a check from then. */
  rise: number | null;
  /** Rules that a check can judge. */
  rules: number;
}

export type ReasonKey = "fresh" | "known" | "cycles" | "expired" | "warnings" | "opaque" | "unread" | "rise";

interface Weight {
  /** The most points the reason can cost, which it comes close to and never passes. */
  most: number;
  /** How many cost half of that. */
  half: number;
  /** What the number is counted against: 100 files, 10 modules, or nothing, when one is bad in code of any size. */
  per: "files" | "modules" | "each";
}

export const WEIGHTS: Record<ReasonKey, Weight> = {
  fresh: { most: 50, half: 3, per: "files" },
  known: { most: 35, half: 15, per: "files" },
  cycles: { most: 15, half: 1, per: "modules" },
  expired: { most: 15, half: 1, per: "each" },
  warnings: { most: 10, half: 10, per: "files" },
  opaque: { most: 10, half: 5, per: "files" },
  unread: { most: 10, half: 2, per: "files" },
  rise: { most: 10, half: 2, per: "files" },
};
const KEYS = Object.keys(WEIGHTS) as ReasonKey[];

/** Smaller code counts as this large, so that one problem among five files is not a fifth of everything. */
export const MIN_FILES = 50;
export const MIN_MODULES = 5;
/** With more of the files unread than this, what the check did find says too little for a number. */
export const MAX_UNREAD_SHARE = 0.1;

export interface Reason {
  key: ReasonKey;
  count: number;
  /** Whole points, at least 1 for anything found. */
  lost: number;
}

/** Why there is no score. */
export type NoScore = "not_set_up" | "no_check" | "failed" | "unreadable" | "no_code" | "no_rules";

export interface Score {
  ok: true;
  score: number;
  version: number;
  files: number;
  /** What cost points, the most first. They add up to what is missing from 100, unless that would be below 0. */
  reasons: Reason[];
}
export type Health = Score | { ok: false; why: NoScore };

function lost(key: ReasonKey, count: number, facts: HealthFacts): number {
  if (!(count > 0)) return 0;
  const w = WEIGHTS[key];
  const size = w.per === "files" ? Math.max(facts.files, MIN_FILES) / 100 : w.per === "modules" ? Math.max(facts.modules, MIN_MODULES) / 10 : 1;
  const x = count / size;
  // Rounded up, so that only code with nothing to say about it has 100; the small step first keeps 5.0000000001 at 5.
  return Math.ceil(Number(((w.most * x) / (x + w.half)).toFixed(6)));
}

const total = (reasons: Reason[]) => Math.max(0, 100 - reasons.reduce((n, r) => n + r.lost, 0));

/** The score of what a check found, or why there is none. */
export function healthOf(facts: HealthFacts): Health {
  if (!(facts.files > 0)) return { ok: false, why: "no_code" };
  if (!(facts.rules > 0)) return { ok: false, why: "no_rules" };
  if (facts.unread === null || facts.unread / facts.files > MAX_UNREAD_SHARE) return { ok: false, why: "unreadable" };
  const reasons = KEYS.map((key) => ({ key, count: facts[key] ?? 0, lost: lost(key, facts[key] ?? 0, facts) }))
    .filter((r) => r.lost > 0)
    .sort((a, b) => b.lost - a.lost);
  return { ok: true, score: total(reasons), version: FORMULA_VERSION, files: facts.files, reasons };
}

export interface Action {
  key: ReasonKey;
  /** Points the score would gain without this reason. */
  gain: number;
}

/**
 * The actions that would raise a score most. A rise in issues is not one of them: it goes away with the issues. Below
 * 0 nothing is gained by one fix alone, so the points it costs decide then.
 */
export function topActions(s: Score, most = 2): Action[] {
  return s.reasons
    .filter((r) => r.key !== "rise")
    .slice(0, most)
    .map((r) => ({ key: r.key, gain: total(s.reasons.filter((o) => o !== r)) - s.score }));
}

/** A score in one of three bands, for its colour. The number is always written beside it. */
export const bandOf = (score: number): "good" | "fair" | "poor" => (score >= 80 ? "good" : score >= 50 ? "fair" : "poor");

export interface OrgPart {
  files: number;
  score: number | null;
  /** The score that stood a week ago, by the same formula, or null when there is none to compare with. */
  before: number | null;
}

export interface OrgScore {
  score: number;
  /** Repositories with a score, which it is made of. */
  scored: number;
  /** Change over a week of the repositories that had a score then too, or null when none had. */
  change: number | null;
}

/**
 * The score of several repositories: their average, each counting by its files (at least MIN_FILES). Rounded down, so
 * that 100 means every one of them has 100. Null when none has a score.
 */
export function orgScore(parts: OrgPart[]): OrgScore | null {
  const average = (list: OrgPart[], of: (p: OrgPart) => number) => {
    const weight = (p: OrgPart) => Math.max(p.files, MIN_FILES);
    return Math.floor(Number((list.reduce((n, p) => n + of(p) * weight(p), 0) / list.reduce((n, p) => n + weight(p), 0)).toFixed(6)));
  };
  const scored = parts.filter((p) => p.score !== null);
  if (!scored.length) return null;
  const both = scored.filter((p) => p.before !== null);
  return {
    score: average(scored, (p) => p.score!),
    scored: scored.length,
    change: both.length ? average(both, (p) => p.score!) - average(both, (p) => p.before!) : null,
  };
}

const many = (n: number, one: string, more: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;

/** What cost the points, in words. */
export const REASON_TEXT: Record<ReasonKey, (n: number) => string> = {
  fresh: (n) => many(n, "new rule break", "new rule breaks"),
  known: (n) => many(n, "known issue", "known issues"),
  cycles: (n) => many(n, "module cycle", "module cycles"),
  expired: (n) => many(n, "expired exception", "expired exceptions"),
  warnings: (n) => many(n, "warning", "warnings"),
  opaque: (n) => many(n, "file with hidden imports", "files with hidden imports"),
  unread: (n) => many(n, "file that could not be read", "files that could not be read"),
  rise: (n) => `${many(n, "more issue", "more issues")} than four weeks before`,
};

/** Why there is no score, in words, and what gives one. */
export const NO_SCORE_TEXT: Record<NoScore, string> = {
  not_set_up: "Voxium is not set up here yet.",
  no_check: "The main branch has not been analysed yet. Voxium does it after each merged pull request.",
  failed: "The last analysis of the main branch ended in an error, so what it would have found is not known.",
  unreadable: "The last analysis could not read enough of the code to give a number.",
  no_code: "The main branch has no code files that Voxium can check.",
  no_rules: "The architecture has no rules that a check can judge yet.",
};

/** The change over a week, in words. */
export const changeText = (change: number): string => (change === 0 ? "no change over a week" : `${change > 0 ? "up" : "down"} ${Math.abs(change)} over a week`);
