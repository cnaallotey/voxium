import { assignModules, moduleConnections } from "./check.js";
import { compileGlobs } from "./glob.js";
import type { Architecture, ProjectGraph } from "./types.js";

/*
 * Change coupling: what changes together in the history of a repository. Two files that keep changing in the same
 * commits depend on each other whether or not one imports the other. Between modules this finds hidden coupling: pairs
 * that change together often but have no dependency the import graph can see, such as through a shared database, a
 * message format or copied code. For one file it tells an agent what usually changes with it, so a change is complete.
 * The history comes from git (see gitHistory in node.ts); this part is pure, so it runs anywhere.
 */

/** Commits that change more files than this are left out: renames, formatting and upgrades say nothing about design. */
export const MAX_FILES_PER_COMMIT = 40;
/** At least this many commits change both, before a pair is reported. */
export const MIN_TOGETHER = 3;
/** A module pair is hidden coupling at or above this share of the commits of the quieter of the two. */
export const HIDDEN_CONFIDENCE = 0.3;

/** Files that change with everything without saying anything about the design: lock files, CI, Voxium's own, docs and images. */
const NOISE = /^(?:voxium|\.github)\/|(?:^|\/)(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|go\.sum|Cargo\.lock|poetry\.lock|composer\.lock|Gemfile\.lock|Package\.resolved|Podfile\.lock|pubspec\.lock)$|\.(?:md|mdx|txt|png|jpe?g|gif|svg|ico|webp|pdf)$/i;

export interface CouplingOptions {
  maxFilesPerCommit?: number;
  minTogether?: number;
  /** Globs of files to leave out, such as the architecture's ignore list. */
  ignore?: string[];
}

export interface FileCoupling {
  file: string;
  /** Commits that changed both. */
  together: number;
  /** together, as a share of the commits that changed the quieter of the two: 0 to 1. */
  confidence: number;
}

export interface ModuleCoupling {
  a: string;
  b: string;
  together: number;
  confidence: number;
  /** Which way the import graph connects them, if at all. */
  dependency: "a->b" | "b->a" | "both" | "none";
}

export interface CouplingReport {
  /** Commits read, and those left out because they changed too many files. */
  commits: number;
  skipped: number;
  /** Module pairs that change together, most coupled first. */
  modules: ModuleCoupling[];
  /** Module pairs that change together often, with no dependency between them. */
  hidden: ModuleCoupling[];
  /** File pairs that change together, most coupled first, at most `limit`. */
  files: Array<{ a: string; b: string; together: number; confidence: number }>;
}

/** The files of each commit that count: no noise, nothing ignored, no commit that changes too much. */
function usable(commits: string[][], opts: CouplingOptions): { kept: string[][]; skipped: number } {
  const max = opts.maxFilesPerCommit ?? MAX_FILES_PER_COMMIT;
  const ignored = compileGlobs(opts.ignore ?? []);
  const kept: string[][] = [];
  let skipped = 0;
  for (const files of commits) {
    const real = [...new Set(files)].filter((f) => f && !NOISE.test(f) && !ignored(f));
    if (real.length > max) skipped++;
    else if (real.length) kept.push(real.sort());
  }
  return { kept, skipped };
}

/** How often each file changed, and how often each pair of files changed together. */
function countPairs(commits: string[][]): { count: Map<string, number>; pairs: Map<string, number> } {
  const count = new Map<string, number>();
  const pairs = new Map<string, number>();
  for (const files of commits) {
    for (let i = 0; i < files.length; i++) {
      count.set(files[i], (count.get(files[i]) ?? 0) + 1);
      for (let j = i + 1; j < files.length; j++) {
        const key = `${files[i]}\0${files[j]}`;
        pairs.set(key, (pairs.get(key) ?? 0) + 1);
      }
    }
  }
  return { count, pairs };
}

const round = (x: number) => Math.round(x * 100) / 100;

/**
 * What changes together, by module and by file. `commits` are the changed paths of each commit, repo relative. With a
 * graph, each module pair says whether imports connect it, and pairs that change together without that are hidden.
 */
export function changeCoupling(commits: string[][], arch: Architecture, graph: ProjectGraph | null, opts: CouplingOptions & { limit?: number } = {}): CouplingReport {
  const min = opts.minTogether ?? MIN_TOGETHER;
  const { kept, skipped } = usable(commits, { ...opts, ignore: [...(opts.ignore ?? []), ...(arch.ignore ?? [])] });

  // Modules: each commit is the set of modules it touched.
  const paths = [...new Set(kept.flat())];
  const modOf = assignModules(arch, paths);
  const byModule = kept.map((files) => [...new Set(files.map((f) => modOf.get(f)).filter((m): m is string => !!m))].sort()).filter((m) => m.length);
  const mods = countPairs(byModule);
  const connected = graph ? moduleConnections(arch, graph) : null;
  const linked = (a: string, b: string) => connected?.has(JSON.stringify([a, b])) ?? false;
  const modules: ModuleCoupling[] = [];
  for (const [key, together] of mods.pairs) {
    if (together < min) continue;
    const [a, b] = key.split("\0");
    const confidence = round(together / Math.min(mods.count.get(a)!, mods.count.get(b)!));
    const ab = linked(a, b);
    const ba = linked(b, a);
    modules.push({ a, b, together, confidence, dependency: ab && ba ? "both" : ab ? "a->b" : ba ? "b->a" : "none" });
  }
  modules.sort((x, y) => y.confidence - x.confidence || y.together - x.together || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
  const hidden = graph ? modules.filter((m) => m.dependency === "none" && m.confidence >= HIDDEN_CONFIDENCE) : [];

  const filesCount = countPairs(kept);
  const files: CouplingReport["files"] = [];
  for (const [key, together] of filesCount.pairs) {
    if (together < min) continue;
    const [a, b] = key.split("\0");
    files.push({ a, b, together, confidence: round(together / Math.min(filesCount.count.get(a)!, filesCount.count.get(b)!)) });
  }
  files.sort((x, y) => y.confidence - x.confidence || y.together - x.together || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
  return { commits: kept.length, skipped, modules, hidden, files: files.slice(0, opts.limit ?? 50) };
}

/**
 * The files that usually change with one file, most coupled first, and whether imports connect each to it, for an agent
 * about to change it. Only pairs that changed together at least `minTogether` times.
 */
export function changesWith(commits: string[][], file: string, graph: ProjectGraph | null, opts: CouplingOptions & { limit?: number } = {}): { file: string; commits: number; changesWith: Array<FileCoupling & { imports: "imports" | "imported by" | "none" }> } {
  const min = opts.minTogether ?? MIN_TOGETHER;
  const { kept } = usable(commits, opts);
  const mine = kept.filter((c) => c.includes(file));
  const others = new Map<string, number>();
  for (const c of mine) for (const f of c) if (f !== file) others.set(f, (others.get(f) ?? 0) + 1);
  const total = new Map<string, number>();
  for (const c of kept) for (const f of c) if (others.has(f)) total.set(f, (total.get(f) ?? 0) + 1);
  const imports = new Set<string>();
  const importedBy = new Set<string>();
  for (const e of graph?.edges ?? []) {
    if (e.from === file && e.to) imports.add(e.to);
    if (e.to === file) importedBy.add(e.from);
  }
  const list = [...others]
    .filter(([, n]) => n >= min)
    .map(([f, together]) => ({
      file: f,
      together,
      confidence: round(together / Math.min(mine.length, total.get(f)!)),
      imports: imports.has(f) ? ("imports" as const) : importedBy.has(f) ? ("imported by" as const) : ("none" as const),
    }))
    .sort((x, y) => y.confidence - x.confidence || y.together - x.together || x.file.localeCompare(y.file))
    .slice(0, opts.limit ?? 15);
  return { file, commits: mine.length, changesWith: list };
}

/** Notes for whoever reviews an inferred architecture: module pairs that change together with no dependency between them. */
export function couplingNotes(report: CouplingReport, max = 5): string[] {
  return report.hidden.slice(0, max).map(
    (m) => `${m.a} and ${m.b} changed together in ${m.together} commits (${Math.round(m.confidence * 100)}% of the quieter one's), but neither imports the other: they may share data, a format or copied code. Consider merging them, or moving what they share into a module both import.`,
  );
}

