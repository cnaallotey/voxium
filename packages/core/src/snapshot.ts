import { assignModules, moduleDependencies } from "./check.js";
import { compileGlobs } from "./glob.js";
import type { Architecture, CheckResult, ProjectGraph, Rule } from "./types.js";

/**
 * What a check of a branch found, for dashboards: counts by module, rule and module pair, and the exceptions with their
 * expiry. Analysis output only: module names, rule ids, counts and the exceptions of the rules, never a line of code or
 * the message of a violation, which can quote one.
 */
export interface Snapshot {
  modules: Array<{ name: string; files: number; /** Place in the layers, from the top, or null when not in them. */ layer: number | null; debt: number }>;
  /**
   * Imports from one module into another. Violating is how many of them the rules forbid. samples are some of the imports
   * themselves, file to file, those the rules forbid first, so that a diagram can show what an edge is made of.
   */
  edges: Array<{ from: string; to: string; imports: number; violating: number; samples?: EdgeSample[] }>;
  rules: Array<{ id: string; type: string; severity: string; new: number; baseline: number; excepted: number; warn: number }>;
  exceptions: Array<{ rule: string; file: string; owner: string; expires: string; expired: boolean }>;
  totals: { files: number; modules: number; new: number; baseline: number; excepted: number; warn: number; edges: number };
  /** The version of the organization's rule set the rules come from, or null. */
  orgVersion: number | null;
  /** The version of the organization's system map the repository's part of it comes from, or null. Missing in older snapshots. */
  systemVersion?: number | null;
  /** Overrides of organization rules, without their reasons. */
  overrides: Array<{ rule: string; action: string; owner: string; expires: string; expired: boolean }>;
  /**
   * Calls between services that the system map's rules forbid, by the service they come from (null when the file is
   * in none) and the service they reach, with how many are known issues. Missing in older snapshots.
   */
  serviceCalls?: ServiceCall[];
  /**
   * Known issues (violations in the baseline, not under an exception) by rule and by the module of the file they are in
   * (null for a file in no module), for tickets in Jira or Linear. Missing in older snapshots, and left out when the
   * snapshot had to be cut to fit: then nothing can be said of which debt was paid.
   */
  debt?: DebtGroup[];
  /** Some edges or exceptions were left out to stay within MAX_SNAPSHOT_BYTES. */
  truncated: boolean;
}

export interface ServiceCall {
  from: string | null;
  to: string;
  count: number;
  /** How many of them are accepted: in the baseline or under an exception. */
  known: number;
}

export interface DebtGroup {
  rule: string;
  module: string | null;
  count: number;
}

const MAX_SERVICE_CALLS = 200;
/** The most debt groups a snapshot lists. More, and the list is left out rather than cut, so none passes for paid. */
export const MAX_DEBT_GROUPS = 1000;

/** The calls between services the system map's rules found, from the violations of SYS-CALLS, SYS-SERVICES and SYS-URLS. */
function serviceCallsOf(arch: Architecture, result: CheckResult): ServiceCall[] {
  const byId = new Map(arch.rules.filter((r) => r.system).map((r) => [r.id, r]));
  if (!byId.size) return [];
  const own = arch.meta?.system?.services ?? [];
  const split = arch.rules.find((r): r is Extract<Rule, { type: "service_dependency" }> => r.type === "service_dependency" && !!r.system);
  const matchers = split ? split.services.map((x) => ({ name: x.name, match: compileGlobs(x.paths) })) : [];
  const serviceOfFile = (f: string) => matchers.find((m) => m.match(f))?.name ?? (own.length === 1 ? own[0] : null);
  const urlMatchers = new Map<string, Array<{ name: string; match: (f: string) => boolean }>>();
  // A service_calls rule has its own folders, when the repository holds several services.
  const serviceOfCall = (r: Rule, f: string) => {
    if (r.type !== "service_calls") return serviceOfFile(f);
    const list = urlMatchers.get(r.id) ?? urlMatchers.set(r.id, r.services.filter((x) => x.paths?.length).map((x) => ({ name: x.name, match: compileGlobs(x.paths!) }))).get(r.id)!;
    return list.find((m) => m.match(f))?.name ?? serviceOfFile(f);
  };
  const out = new Map<string, ServiceCall>();
  for (const v of result.violations) {
    const r = byId.get(v.ruleId);
    if (!r) continue;
    const key = v.id.slice(v.ruleId.length + 1);
    const target = key.includes("=>") ? key.slice(key.lastIndexOf("=>") + 2) : key.slice(key.lastIndexOf("->") + 2);
    let to: string | undefined;
    if (r.type === "deny_external") {
      const pkg = r.packages.find((p) => target === p || target.startsWith(`${p}/`));
      to = pkg ? r.system?.services?.[pkg] : undefined;
    } else if (r.type === "service_calls") {
      to = r.known.includes(target) ? target : undefined;
    } else if (r.type === "service_dependency") {
      // Through a file in no service, the key ends in the service it leads to; otherwise in the file or Go folder.
      to = key.includes("=>") ? (r.services.some((x) => x.name === target) ? target : undefined) : matchers.find((m) => m.match(target) || m.match(`${target}/x`))?.name;
    }
    if (!to) continue;
    // A manifest entry names the service it belongs to: file#service->target.
    const workload = r.type === "service_calls" ? /#([^#]+)->[^>]*$/.exec(key)?.[1] : undefined;
    const from = workload ?? serviceOfCall(r, v.file);
    const k = `${from ?? ""}\u0000${to}`;
    const call = out.get(k) ?? { from, to, count: 0, known: 0 };
    call.count++;
    if (v.baseline || v.excepted) call.known++;
    out.set(k, call);
  }
  return [...out.values()].sort((a, b) => b.count - a.count).slice(0, MAX_SERVICE_CALLS);
}

/** One import behind an edge: the importing file and line, the imported file, and the file outside the modules it passes through. */
export interface EdgeSample {
  from: string;
  to: string;
  line?: number;
  via?: string;
  violating: boolean;
}

/** The most imports kept for each edge. */
export const MAX_EDGE_SAMPLES = 20;

/** The most a snapshot may take as JSON. */
export const MAX_SNAPSHOT_BYTES = 200 * 1024;
/** The most exceptions a snapshot lists; the totals still count all of them. */
const MAX_EXCEPTIONS = 500;

const bytes = (s: Snapshot) => new TextEncoder().encode(JSON.stringify(s)).length;

/** Whether the rules forbid an import from one module to another: upward against the layers, or a deny_dependency. */
export function forbiddenEdge(arch: Architecture, from: string, to: string): boolean {
  if (from === to) return false;
  if (arch.rules.some((r) => r.type === "deny_dependency" && r.from === from && r.to === to)) return true;
  if (!arch.rules.some((r) => r.type === "layers")) return false;
  const a = arch.layers.indexOf(from);
  const b = arch.layers.indexOf(to);
  return a !== -1 && b !== -1 && b < a;
}

/** A snapshot of a branch from its graph and the result of checking it, within MAX_SNAPSHOT_BYTES. */
export function buildSnapshot(arch: Architecture, graph: ProjectGraph, result: CheckResult, today: Date = new Date()): Snapshot {
  const modOf = assignModules(arch, graph.files);
  const names = Object.keys(arch.modules);
  const fileCount = new Map<string, number>(names.map((n) => [n, 0]));
  for (const m of modOf.values()) fileCount.set(m, (fileCount.get(m) ?? 0) + 1);

  const pairs = new Map<string, { from: string; to: string; imports: number; violating: number; samples: EdgeSample[] }>();
  for (const d of moduleDependencies(graph, modOf)) {
    if (!d.toMod || d.toMod === d.fromMod || !d.to) continue;
    const key = JSON.stringify([d.fromMod, d.toMod]);
    const edge = pairs.get(key) ?? { from: d.fromMod, to: d.toMod, imports: 0, violating: 0, samples: [] };
    const violating = forbiddenEdge(arch, d.fromMod, d.toMod);
    edge.imports++;
    if (violating) edge.violating++;
    edge.samples.push({ from: d.from, to: d.to, ...(d.line ? { line: d.line } : {}), ...(d.via ? { via: d.via } : {}), violating });
    pairs.set(key, edge);
  }
  // The same files every time, those the rules forbid first.
  for (const edge of pairs.values()) {
    edge.samples.sort((a, b) => Number(b.violating) - Number(a.violating) || (a.from < b.from ? -1 : a.from > b.from ? 1 : (a.line ?? 0) - (b.line ?? 0)));
    edge.samples = edge.samples.slice(0, MAX_EDGE_SAMPLES);
  }

  const rules = new Map(arch.rules.map((r) => [r.id, { id: r.id, type: r.type, severity: r.severity, new: 0, baseline: 0, excepted: 0, warn: 0 }]));
  const debt = new Map<string, number>();
  const groups = new Map<string, DebtGroup>();
  const totals = { files: graph.files.length, modules: names.length, new: 0, baseline: 0, excepted: 0, warn: 0, edges: 0 };
  for (const v of result.violations) {
    const row = rules.get(v.ruleId);
    const kind = v.excepted ? "excepted" : v.baseline ? "baseline" : v.severity === "warn" ? "warn" : "new";
    if (row) row[kind]++;
    totals[kind]++;
    if (kind === "baseline") {
      const m = modOf.get(v.file);
      if (m) debt.set(m, (debt.get(m) ?? 0) + 1);
      const k = JSON.stringify([v.ruleId, m ?? null]);
      const g = groups.get(k) ?? { rule: v.ruleId, module: m ?? null, count: 0 };
      g.count++;
      groups.set(k, g);
    }
  }

  const day = today.toISOString().slice(0, 10);
  const exceptions = [...arch.exceptions]
    .sort((a, b) => (a.expires < b.expires ? -1 : a.expires > b.expires ? 1 : 0))
    .map((e) => ({ rule: e.rule, file: e.file, owner: e.owner, expires: e.expires, expired: e.expires < day }));

  // Most telling first, so that what is cut to fit is what matters least.
  const edges = [...pairs.values()].sort((a, b) => b.violating - a.violating || b.imports - a.imports || (a.from + "\0" + a.to < b.from + "\0" + b.to ? -1 : 1));
  totals.edges = edges.length;
  const snapshot: Snapshot = {
    modules: names.map((name) => ({ name, files: fileCount.get(name) ?? 0, layer: arch.layers.includes(name) ? arch.layers.indexOf(name) : null, debt: debt.get(name) ?? 0 })),
    edges,
    rules: [...rules.values()],
    exceptions: exceptions.slice(0, MAX_EXCEPTIONS),
    totals,
    orgVersion: arch.meta?.orgRules?.version ?? null,
    systemVersion: arch.meta?.system?.version ?? null,
    serviceCalls: serviceCallsOf(arch, result),
    ...(groups.size <= MAX_DEBT_GROUPS
      ? { debt: [...groups.values()].sort((a, b) => (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : (a.module ?? "") < (b.module ?? "") ? -1 : (a.module ?? "") > (b.module ?? "") ? 1 : 0)) }
      : {}),
    overrides: (arch.overrides ?? []).map((o) => ({ rule: o.rule, action: o.action, owner: o.owner, expires: o.expires, expired: o.expires < day })),
    truncated: exceptions.length > MAX_EXCEPTIONS,
  };
  if (bytes(snapshot) <= MAX_SNAPSHOT_BYTES) return snapshot;
  // Fewer imports for each edge first, then none, then cut the edges by halves until it fits, then the exceptions, then
  // everything but the totals.
  snapshot.truncated = true;
  for (const keep of [5, 0]) {
    if (bytes(snapshot) <= MAX_SNAPSHOT_BYTES) return snapshot;
    snapshot.edges = snapshot.edges.map(({ samples, ...e }) => (keep ? { ...e, samples: (samples ?? []).slice(0, keep) } : e));
  }
  if (bytes(snapshot) <= MAX_SNAPSHOT_BYTES) return snapshot;
  const bare = snapshot.edges;
  let keep = bare.length;
  while (keep > 0 && bytes(snapshot) > MAX_SNAPSHOT_BYTES) snapshot.edges = bare.slice(0, (keep = Math.floor(keep / 2)));
  while (snapshot.exceptions.length && bytes(snapshot) > MAX_SNAPSHOT_BYTES) snapshot.exceptions = snapshot.exceptions.slice(0, Math.floor(snapshot.exceptions.length / 2));
  // Debt is left out whole, never cut, so that no group passes for paid.
  if (bytes(snapshot) > MAX_SNAPSHOT_BYTES) delete snapshot.debt;
  if (bytes(snapshot) > MAX_SNAPSHOT_BYTES) snapshot.rules = snapshot.rules.slice(0, 100);
  if (bytes(snapshot) > MAX_SNAPSHOT_BYTES) snapshot.modules = snapshot.modules.slice(0, 100);
  // Names have no length limit of their own, so what is left can still be too large: then only the totals stay.
  if (bytes(snapshot) > MAX_SNAPSHOT_BYTES) return { ...snapshot, modules: [], edges: [], rules: [], exceptions: [], overrides: [], debt: undefined };
  return snapshot;
}
