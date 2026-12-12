import type { Architecture, Rule, Severity } from "@voxium/core";

/**
 * The steps of the map editor: moving a module in or out of the layers, forbidding or allowing an import between two
 * modules, renaming a module and splitting one in two. Each takes the draft and gives a new one, or says why it cannot.
 * Nothing here is trusted: what the editor sends goes out as a proposal, which the server checks in full and an Owner or
 * Team Leader approves. These run in the browser, so they import only types from core.
 */

/** A module name the editor may give: what the setup editor allows too. */
export const MODULE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
/**
 * A name of digits alone. JavaScript keeps such keys of an object first, whatever order they were written in, and the
 * first module whose paths match a file takes it: a module given such a name would move ahead of the others and take
 * their files. The editor gives none, and splits none, as it cannot put a module before one.
 */
const DIGITS = /^[0-9]+$/;
/** The most wildcards a path the editor adds may have, as for the setup editor. */
export const MAX_WILDCARDS = 16;
/** The most globs a new module of a split may have, and how long each may be. */
export const MAX_SPLIT_PATHS = 20;
export const MAX_GLOB = 512;
/** How long the reason for forbidding an import may be. */
export const MAX_REASON = 1000;

export type Step = { ok: true; arch: Architecture; said: string } | { ok: false; why: string };

/** Whether the rules have a module of this name of their own, and not something every object has, like "constructor". */
export const hasModule = (a: Architecture, name: string) => Object.prototype.hasOwnProperty.call(a.modules, name);

/** The words of a layers rule for an order, as core writes them (core's layersDescription). */
export const layersWords = (layers: string[]) => `Modules may only import from their own module or from modules lower in the layer order: ${layers.join(" > ")}.`;

/** The rules with new layers, and a layers rule's own words following the new order when they were core's for the old one. */
function withLayers(a: Architecture, layers: string[], rules: Rule[] = a.rules): Architecture {
  const before = layersWords(a.layers);
  return {
    ...a,
    layers,
    rules: rules.map((r) => (r.type === "layers" && r.description === before ? { ...r, description: layersWords(layers) } : r)),
  };
}

/** Move a module to a place in the layers, counted from the top, or out of them with null. */
export function moveModule(a: Architecture, name: string, to: number | null): Step {
  if (!hasModule(a, name)) return { ok: false, why: `There is no module ${name}.` };
  const rest = a.layers.filter((l) => l !== name);
  if (to === null) {
    if (rest.length === a.layers.length) return { ok: false, why: `${name} is not in the layers.` };
    return { ok: true, arch: withLayers(a, rest), said: `Took ${name} out of the layers, so the layer order no longer limits what it imports or what imports it.` };
  }
  const at = Math.max(0, Math.min(Math.trunc(to), rest.length));
  const layers = [...rest.slice(0, at), name, ...rest.slice(at)];
  if (layers.join("\n") === a.layers.join("\n")) return { ok: false, why: `${name} is already there.` };
  const was = a.layers.indexOf(name);
  return {
    ok: true,
    arch: withLayers(a, layers),
    said: was === -1 ? `Put ${name} in the layers at place ${at + 1} of ${layers.length}.` : `Moved ${name} from layer ${was + 1} to layer ${at + 1} of ${layers.length}.`,
  };
}

/** A rule naming the new name of a module where it named the old one. Only module fields: services have names of their own. */
function renameIn(r: Rule, from: string, to: string): Rule {
  const n = (m: string) => (m === from ? to : m);
  switch (r.type) {
    case "deny_dependency":
      // The editor's own words follow the new name, as the layers rule's do.
      return { ...r, from: n(r.from), to: n(r.to), ...(r.description === denyWords(r.from, r.to) ? { description: denyWords(n(r.from), n(r.to)) } : {}) };
    case "deny_external":
      return { ...r, module: n(r.module), ...(r.except ? { except: r.except.map(n) } : {}) };
    case "naming":
    case "public_api":
      return { ...r, module: n(r.module) };
    case "placement":
      return { ...r, modules: r.modules.map(n) };
    default:
      return r;
  }
}

/** Why a new module name cannot be used, or null. */
function nameProblem(a: Architecture, name: string): string | null {
  if (!MODULE_NAME.test(name)) return "A module name is 1 to 64 letters, digits, - and _, starting with a letter or digit.";
  if (DIGITS.test(name)) return "A module name needs a letter, - or _: one of digits alone would move ahead of the other modules and take their files.";
  if (hasModule(a, name)) return `There is already a module ${name}.`;
  return null;
}

/** Rename a module, and every layer, rule and contract that names it. */
export function renameModule(a: Architecture, from: string, raw: string): Step {
  const to = raw.trim();
  if (!hasModule(a, from)) return { ok: false, why: `There is no module ${from}.` };
  if (to === from) return { ok: false, why: "That is its name already." };
  const why = nameProblem(a, to);
  if (why) return { ok: false, why };
  const modules = Object.fromEntries(Object.entries(a.modules).map(([k, v]) => [k === from ? to : k, v]));
  const layers = a.layers.map((l) => (l === from ? to : l));
  const rules = a.rules.map((r) => renameIn(r, from, to));
  const org = rules.filter((r, i) => a.rules[i].org && JSON.stringify(r) !== JSON.stringify(a.rules[i])).map((r) => r.id);
  if (org.length) return { ok: false, why: `Rule ${org.join(", ")} comes from your organization's rules and names ${from}, so ${from} keeps its name.` };
  const contracts = a.contracts?.map((c) => (c.owner === from ? { ...c, owner: to } : c));
  const named = rules.filter((r, i) => r !== a.rules[i] && JSON.stringify(r) !== JSON.stringify(a.rules[i])).map((r) => r.id);
  return {
    ok: true,
    arch: { ...withLayers({ ...a, modules }, layers, rules), ...(contracts ? { contracts } : {}) },
    said: `Renamed ${from} to ${to}${named.length ? `, and in ${named.length === 1 ? "rule" : "rules"} ${named.join(", ")}` : ""}.`,
  };
}

/** Why a glob cannot be a path of a new module, or null: what the setup editor and the server refuse too. */
function globProblem(g: string): string | null {
  if (g.length > MAX_GLOB) return `A path may be at most ${MAX_GLOB} characters.`;
  if (g.startsWith("/") || g.includes("\\") || /^[a-z]:/i.test(g) || g.split("/").includes("..")) return `${g} is not a path inside the repository.`;
  if (/[*?]/.test(g.split("/")[0])) return `${g} must start with a folder name, so that the new module cannot take in every file.`;
  if (g.replace(/[^*?]/g, "").length > MAX_WILDCARDS) return `${g} may have at most ${MAX_WILDCARDS} wildcards.`;
  return null;
}

/**
 * Split a module: a new module takes the files of these paths. It goes before the module it comes from, as the first
 * module whose paths match a file is that file's module, and in the layers just above it. It keeps the same owners.
 */
export function splitModule(a: Architecture, from: string, raw: string, globs: string[]): Step {
  const part = raw.trim();
  if (!hasModule(a, from)) return { ok: false, why: `There is no module ${from}.` };
  if (DIGITS.test(from)) return { ok: false, why: `${from} is a name of digits alone, which comes ahead of every module, so no module can go before it to take its files. Rename it first.` };
  const why = nameProblem(a, part);
  if (why) return { ok: false, why };
  const paths = [...new Set(globs.map((g) => g.trim()).filter(Boolean))];
  if (!paths.length) return { ok: false, why: "Give the paths of the files the new module takes, one a line." };
  if (paths.length > MAX_SPLIT_PATHS) return { ok: false, why: `A module may have at most ${MAX_SPLIT_PATHS} paths.` };
  for (const g of paths) {
    const bad = globProblem(g);
    if (bad) return { ok: false, why: bad };
  }
  const owners = a.modules[from].owners;
  // Built from entries, as assigning would set the prototype for a module named __proto__ rather than keep it.
  const modules: Architecture["modules"] = Object.fromEntries(
    Object.entries(a.modules).flatMap(([k, v]) => (k === from ? [[part, { paths, ...(owners ? { owners: [...owners] } : {}) }], [k, v]] : [[k, v]])),
  );
  const at = a.layers.indexOf(from);
  const layers = at === -1 ? a.layers : [...a.layers.slice(0, at), part, ...a.layers.slice(at)];
  return {
    ok: true,
    arch: withLayers({ ...a, modules }, layers),
    // It goes just before the module it comes from, so it takes matching files from that one and those listed after it.
    said: `Split ${part} out of ${from}: files matching ${paths.join(", ")} that ${from} or a module listed after it held belong to ${part} now${at === -1 ? "" : `, one layer above ${from}`}.`,
  };
}

/** What the rules say of imports from one module into another, as core's forbiddenEdge decides it. */
export type ImportState = { state: "same" } | { state: "allowed" } | { state: "layers" } | { state: "rule"; rules: string[] };

export function importState(a: Architecture, from: string, to: string): ImportState {
  if (from === to) return { state: "same" };
  const rules = a.rules.filter((r) => r.type === "deny_dependency" && r.from === from && r.to === to).map((r) => r.id);
  if (rules.length) return { state: "rule", rules };
  if (!a.rules.some((r) => r.type === "layers")) return { state: "allowed" };
  const i = a.layers.indexOf(from);
  const j = a.layers.indexOf(to);
  return i !== -1 && j !== -1 && j < i ? { state: "layers" } : { state: "allowed" };
}

/** The words of a rule the editor makes to forbid imports. */
const denyWords = (from: string, to: string) => `Code in ${from} must not import ${to}.`;

/**
 * A rule id that nothing in the rules uses yet: NODEP01, NODEP02 and on. Not one an exception or override still names,
 * which would apply to the new rule.
 */
function freeId(a: Architecture): string {
  const ids = new Set([...a.rules.map((r) => r.id), ...a.exceptions.map((e) => e.rule), ...(a.overrides ?? []).map((o) => o.rule)]);
  for (let n = 1; ; n++) {
    const id = `NODEP${String(n).padStart(2, "0")}`;
    if (!ids.has(id)) return id;
  }
}

/** Forbid imports from one module into another with a new deny_dependency rule. */
export function forbidImport(a: Architecture, from: string, to: string, reason: string, severity: Severity = "block"): Step {
  if (!hasModule(a, from) || !hasModule(a, to)) return { ok: false, why: "Choose two modules of the rules." };
  if (from === to) return { ok: false, why: "A module may always import itself." };
  const state = importState(a, from, to);
  if (state.state === "rule") return { ok: false, why: `Rule ${state.rules.join(", ")} already forbids it.` };
  const rationale = reason.trim();
  if (!rationale) return { ok: false, why: "Say why, so whoever is stopped by the rule knows." };
  if (rationale.length > MAX_REASON) return { ok: false, why: `The reason may be at most ${MAX_REASON} characters.` };
  const id = freeId(a);
  const rule: Rule = { id, type: "deny_dependency", from, to, description: denyWords(from, to), rationale, severity };
  return {
    ok: true,
    arch: { ...a, rules: [...a.rules, rule] },
    said: `Forbade imports from ${from} into ${to} with rule ${id}${severity === "warn" ? ", as a warning" : ""}${state.state === "layers" ? ". The layer order forbids them already, so this keeps them forbidden if the order changes" : ""}.`,
  };
}

/**
 * Allow imports from one module into another by removing the deny_dependency rules that forbid them. A rule from the
 * organization's rules stays: an override is how a repository steps out of one. When the layer order forbids them, it
 * says what to move instead.
 */
export function allowImport(a: Architecture, from: string, to: string): Step {
  const state = importState(a, from, to);
  if (state.state === "same" || state.state === "allowed") return { ok: false, why: `Imports from ${from} into ${to} are allowed already.` };
  if (state.state === "layers") {
    return { ok: false, why: `The layer order forbids them: ${to} is above ${from}. Move ${from} above ${to}, or take one of them out of the layers.` };
  }
  const org = a.rules.filter((r) => state.rules.includes(r.id) && r.org).map((r) => r.id);
  if (org.length) return { ok: false, why: `Rule ${org.join(", ")} comes from your organization's rules. Ask for an override of it instead.` };
  // Its exceptions go with it, so that none applies to a rule given its id later.
  const dropped = a.exceptions.filter((e) => state.rules.includes(e.rule)).length;
  const after = { ...a, rules: a.rules.filter((r) => !state.rules.includes(r.id)), exceptions: a.exceptions.filter((e) => !state.rules.includes(e.rule)) };
  const still = importState(after, from, to).state === "layers";
  return {
    ok: true,
    arch: after,
    said: `Removed rule ${state.rules.join(", ")}, which forbade imports from ${from} into ${to}${dropped ? `, with its ${dropped === 1 ? "exception" : `${dropped} exceptions`}` : ""}${still ? ". The layer order still forbids them" : ""}.`,
  };
}

/** Imports between modules, by the names the draft gives them now. */
export interface MapEdge {
  from: string;
  to: string;
  imports: number;
}

/**
 * The imports of the last check, under the names the modules have in the draft. names holds every module of the rules
 * the draft started from, under its name now: imports of a module it does not hold, as a stale check may have, are left
 * out, and a module split off has none yet, as its files are known only after the next check.
 */
export function draftEdges(edges: MapEdge[], names: Record<string, string>, a: Architecture): MapEdge[] {
  const out: MapEdge[] = [];
  for (const e of edges) {
    if (!Object.prototype.hasOwnProperty.call(names, e.from) || !Object.prototype.hasOwnProperty.call(names, e.to)) continue;
    const from = names[e.from];
    const to = names[e.to];
    if (from !== to && hasModule(a, from) && hasModule(a, to)) out.push({ from, to, imports: e.imports });
  }
  return out;
}
