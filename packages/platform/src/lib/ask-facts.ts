import { assignModules, checkArchitecture, effectiveRules, moduleConnections, type Architecture, type ProjectGraph, type Rule, type Snapshot } from "@voxium/core";

/*
 * What a question about the architecture can be answered with exactly, without a model: whether one module may import
 * another, which modules a module may import, and which module a path belongs to. The verdicts come from the check of
 * @voxium/core itself, run on made-up files of the modules, so that they are the ones a pull request would get.
 */

/** "warned": it breaks a rule that only warns, so it can still be merged. */
export type Verdict = "allowed" | "warned" | "forbidden";

export interface ImportFact {
  from: string;
  to: string;
  verdict: Verdict;
  /** Why not, in Voxium's words, one for each rule it breaks. */
  broken: Array<{ rule: string; blocks: boolean; why: string }>;
  /** When `to` may only be imported through its entry files: those, and the rule that says so. */
  entries: { rule: string; globs: string[]; blocks: boolean } | null;
  /** Exceptions in force that let some files break one of those rules. */
  exceptions: number;
  /** How often `from` imports `to` on the last map, or null without a map. */
  today: number | null;
  /** Both are in one cycle on the last map already, which the check does not count again for one more import. */
  inCycle: boolean;
  /** There is no map, so a cycle this import would close is not seen. */
  cyclesUnknown: boolean;
  /** Rules about the folders of services, which judge the files of an import and not its modules. */
  alsoCheckedBy: string[];
}

type Edges = Pick<Snapshot, "edges">;
const day = (today: Date) => today.toISOString().slice(0, 10);
const MODULE_RULES: ReadonlySet<Rule["type"]> = new Set<Rule["type"]>(["layers", "no_cycles", "deny_dependency"]);

/** The architecture with a folder of its own for each module, and only the rules that judge modules. */
function madeUp(arch: Architecture, today: Date) {
  const names = Object.keys(arch.modules);
  const index = new Map(names.map((n, i) => [n, i]));
  const rules = effectiveRules(arch, day(today)).rules;
  const small: Architecture = {
    version: 1,
    modules: Object.fromEntries(names.map((n, i) => [n, { paths: [`m${i}/**`] }])),
    layers: arch.layers,
    rules: rules.filter((r) => MODULE_RULES.has(r.type)),
    exceptions: [],
  };
  const edge = (from: string, to: string, file: string) => ({ from: `m${index.get(from)}/${file}`, to: `m${index.get(to)}/code.ts`, specifier: to });
  const graph = (edges: ProjectGraph["edges"]): ProjectGraph => ({ root: ".", files: [...new Set(edges.flatMap((e) => [e.from, e.to!]))], lines: {}, edges, opaque: [], unparsed: [] });
  return { names, index, rules, small, edge, graph };
}

const isModule = (arch: Architecture, name: string) => Object.hasOwn(arch.modules, name);

/** The imports between modules the last map saw, of modules the rules still have. */
const known = (arch: Architecture, map: Edges | null) => (map?.edges ?? []).filter((e) => isModule(arch, e.from) && isModule(arch, e.to) && e.from !== e.to);

/** Everything each module depends on, directly or through others, as the last map has it. */
function reaches(edges: Edges["edges"]): (from: string) => Set<string> {
  const next = new Map<string, string[]>();
  for (const e of edges) (next.get(e.from) ?? next.set(e.from, []).get(e.from)!).push(e.to);
  const done = new Map<string, Set<string>>();
  return (from) => {
    const before = done.get(from);
    if (before) return before;
    const seen = new Set<string>();
    const queue = [from];
    for (let i = 0; i < queue.length; i++) for (const m of next.get(queue[i]) ?? []) if (!seen.has(m)) seen.add(m), queue.push(m);
    done.set(from, seen);
    return seen;
  };
}

function why(rule: Rule | undefined, from: string, to: string): string {
  if (rule?.type === "layers") return `${to} is above ${from} in the layer order, and a module may only import from itself or from modules below it`;
  if (rule?.type === "no_cycles") return `${to} already depends on ${from}, directly or through other modules, so this import would close a cycle`;
  return `the rule does not let ${from} depend on ${to}`;
}

/**
 * Whether one module may import another, as the check would judge a new import between them today. Both have to be
 * modules of the architecture.
 */
export function importFacts(arch: Architecture, map: Edges | null, pairs: Array<[from: string, to: string]>, today = new Date()): ImportFact[] {
  const asked = pairs.filter(([a, b]) => isModule(arch, a) && isModule(arch, b));
  if (!asked.length) return [];
  const { rules, small, edge, graph } = madeUp(arch, today);
  const byId = new Map(rules.map((r) => [r.id, r]));
  const now = known(arch, map).map((e) => edge(e.from, e.to, "code.ts"));
  const before = graph(now);
  const baseline = checkArchitecture(small, before, { today }).violations.map((v) => v.id);
  const connections = moduleConnections(small, before);
  const reached = reaches(known(arch, map));
  return asked.map(([from, to]) => {
    const violations = from === to ? [] : checkArchitecture(small, graph([...now, edge(from, to, "new.ts")]), { baseline, connections, today }).violations.filter((v) => !v.baseline && !v.excepted);
    const broken = violations.map((v) => ({ rule: v.ruleId, blocks: v.severity === "block", why: why(byId.get(v.ruleId), from, to) }));
    const api = from === to ? undefined : rules.find((r) => r.type === "public_api" && r.module === to);
    return {
      from,
      to,
      verdict: broken.some((b) => b.blocks) ? "forbidden" : broken.length ? "warned" : "allowed",
      broken,
      entries: api?.type === "public_api" ? { rule: api.id, globs: api.entries, blocks: api.severity === "block" } : null,
      exceptions: arch.exceptions.filter((e) => e.expires >= day(today) && broken.some((b) => b.rule === e.rule)).length,
      today: map ? known(arch, map).filter((e) => e.from === from && e.to === to).reduce((n, e) => n + e.imports, 0) : null,
      inCycle: from !== to && rules.some((r) => r.type === "no_cycles") && reached(from).has(to) && reached(to).has(from),
      cyclesUnknown: !map && rules.some((r) => r.type === "no_cycles"),
      alsoCheckedBy: from === to ? [] : rules.filter((r) => r.type === "service_dependency").map((r) => r.id),
    };
  });
}

export interface MayImport {
  module: string;
  allowed: string[];
  warned: string[];
  forbidden: string[];
  /** Outside packages the rules keep out of the module. */
  packages: string[];
}

/** What each of these modules may import of all the others: the verdicts of importFacts, for many pairs at once. */
export function mayImport(arch: Architecture, map: Edges | null, modules: string[], today = new Date()): MayImport[] {
  const from = modules.filter((m) => isModule(arch, m));
  if (!from.length) return [];
  const { names, rules, small, edge, graph } = madeUp(arch, today);
  // Layers and denied dependencies judge each import on its own, so one check judges them all. Cycles would see each
  // other's imports, so they are told from the map: a new import closes one when its target already leads back.
  const perImport = { ...small, rules: small.rules.filter((r) => r.type !== "no_cycles") };
  const all = from.flatMap((a) => names.filter((b) => b !== a).map((b) => edge(a, b, "new.ts")));
  const worst = new Map<string, Verdict>();
  const note = (key: string, blocks: boolean) => {
    if (blocks) worst.set(key, "forbidden");
    else if (!worst.has(key)) worst.set(key, "warned");
  };
  for (const v of checkArchitecture(perImport, graph(all), { today }).violations) note(v.id.slice(v.ruleId.length + 1), v.severity === "block");
  const cycles = rules.filter((r) => r.type === "no_cycles");
  const reached = reaches(known(arch, map));
  return from.map((a) => {
    if (cycles.length) {
      for (const b of names) {
        // One that is in a cycle with this module already closes no new one.
        if (b === a || !reached(b).has(a) || reached(a).has(b)) continue;
        const e = edge(a, b, "new.ts");
        for (const r of cycles) note(`${e.from}->${e.to}`, r.severity === "block");
      }
    }
    const of = (v: Verdict) => names.filter((b) => b !== a && (worst.get(`${edge(a, b, "new.ts").from}->${edge(a, b, "new.ts").to}`) ?? "allowed") === v);
    return {
      module: a,
      allowed: of("allowed"),
      warned: of("warned"),
      forbidden: of("forbidden"),
      packages: [...new Set(rules.flatMap((r) => (r.type === "deny_external" && (r.module === "*" ? !r.except?.includes(a) : r.module === a) ? r.packages : [])))],
    };
  });
}

/** Words of a text, lower case and one space apart, with camelCase and punctuation taken apart. */
export const words = (s: string): string =>
  s
    .replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, "$1 $2")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

export interface Mention {
  name: string;
  /** Where it starts in words(question). */
  at: number;
}

/**
 * The names a question uses, in order: whole names, however they are written ("data-access", "data access"), or the last
 * part of one such as packages/core when no other name ends the same. The longest name wins where two overlap.
 */
export const mentions = (question: string, names: string[]): Mention[] => read(question, names).named;

/** The names a question uses, and its words with those names blotted out, so that none is taken for a verb. */
function read(question: string, names: string[]): { named: Mention[]; rest: string } {
  let text = ` ${words(question)} `;
  const lasts = new Map<string, number>();
  const last = (n: string) => words(n.split("/").pop() ?? "");
  for (const n of names) lasts.set(last(n), (lasts.get(last(n)) ?? 0) + 1);
  const phrases = names.flatMap((name) => {
    const full = words(name);
    const end = last(name);
    return [full, ...(end !== full && end.length > 1 && lasts.get(end) === 1 ? [end] : [])].filter(Boolean).map((phrase) => ({ name, phrase }));
  });
  phrases.sort((a, b) => b.phrase.length - a.phrase.length);
  const found: Mention[] = [];
  for (const { name, phrase } of phrases) {
    for (let i = text.indexOf(` ${phrase} `); i !== -1; i = text.indexOf(` ${phrase} `, i + 1)) {
      found.push({ name, at: i });
      // Taken, so that no shorter name is read into it.
      text = `${text.slice(0, i + 1)}${"#".repeat(phrase.length)}${text.slice(i + 1 + phrase.length)}`;
    }
  }
  const seen = new Set<string>();
  return { named: found.sort((a, b) => a.at - b.at).filter((m) => !seen.has(m.name) && seen.add(m.name)), rest: text };
}

const VERB = /\b(?:import|use|depend|call|access|reach|load|require|reference|know|talk)(?:s|es|d|ed|ing|ment)?\b/;
const PASSIVE = /\b(?:imported|used|called|accessed|reached|loaded|required|referenced)(?: directly)? (?:by|from|in|inside|into)\b/;
/** The most pairs of modules one question is worked out for. */
export const MAX_PAIRS = 6;

/**
 * The imports a question asks about, as far as its words say: the modules before the verb import those after it, the
 * other way round for "be used by". `sure` is false when the words do not say which way, and both ways are given.
 */
export function askedPairs(question: string, modules: string[]): { pairs: Array<[from: string, to: string]>; sure: boolean } {
  const { named, rest } = read(question, modules);
  if (named.length < 2) return { pairs: [], sure: false };
  const verb = VERB.exec(rest);
  const before = verb ? named.filter((m) => m.at < verb.index) : [];
  const after = verb ? named.filter((m) => m.at > verb.index) : [];
  if (before.length && after.length) {
    const [from, to] = PASSIVE.test(rest) ? [after, before] : [before, after];
    return { pairs: from.flatMap((a) => to.map((b): [string, string] => [a.name, b.name])).slice(0, MAX_PAIRS), sure: true };
  }
  const [a, b] = named;
  return { pairs: [[a.name, b.name], [b.name, a.name]], sure: false };
}

/** Paths a question names, and the module each is in, or null for one in none. */
export function askedPaths(arch: Architecture, question: string): Array<{ path: string; module: string | null }> {
  const paths = [...new Set(question.match(/[\p{L}\p{N}_@.\-[\]()]+(?:\/[\p{L}\p{N}_@.\-[\]()]+)+/gu) ?? [])]
    .map((p) => p.replace(/^\.\//, "").replace(/[.)]+$/, ""))
    .filter((p) => p && !p.includes("..") && !isModule(arch, p))
    .slice(0, 3);
  // A folder is asked about as a file in it.
  const asFile = (p: string) => (/\.[a-z0-9]+$/i.test(p) ? p : `${p}/file.ts`);
  const modOf = assignModules(arch, paths.map(asFile));
  return paths.map((path) => ({ path, module: modOf.get(asFile(path)) ?? null }));
}

const list = (items: string[], max = 8) => `${items.slice(0, max).join(", ")}${items.length > max ? ` and ${items.length - max} more` : ""}`;

/** A verdict as a sentence, the same on the page and in what the model is told. */
export function factInWords(f: ImportFact): string {
  if (f.from === f.to) return `Code in ${f.from} may import other code in ${f.from}.`;
  const out: string[] = [];
  const reasons = f.broken.map((b) => `${b.why} (${b.rule}${b.blocks ? "" : ", which only warns"})`).join("; ");
  if (f.verdict === "forbidden") out.push(`No, ${f.from} may not import from ${f.to}: ${reasons}.`);
  else if (f.verdict === "warned") out.push(`${f.from} can import from ${f.to}, but the check warns about it: ${reasons}.`);
  else out.push(`Yes, ${f.from} may import from ${f.to}.`);
  if (f.verdict !== "forbidden" && f.entries) out.push(`${f.entries.blocks ? "Only" : "It should go"} through its entry files: ${list(f.entries.globs)} (${f.entries.rule}).`);
  if (f.exceptions) out.push(`${f.exceptions === 1 ? "One exception lets" : `${f.exceptions} exceptions let`} some files do it for now.`);
  if (f.today) out.push(`On the last map it does so ${f.today === 1 ? "once" : `${f.today} times`}.`);
  if (f.verdict !== "forbidden" && f.inCycle) out.push("The two already depend on each other in a cycle, so one more import is not a new break.");
  if (f.alsoCheckedBy.length) out.push(`${list(f.alsoCheckedBy)} also judges which services' folders may import each other, which this does not cover.`);
  if (f.verdict !== "forbidden" && f.cyclesUnknown) out.push("There is no map of the main branch yet, so a cycle it might close is not seen here.");
  return out.join(" ");
}
