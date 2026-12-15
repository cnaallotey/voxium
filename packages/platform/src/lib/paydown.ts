import {
  ARCH_FILE_PATH,
  BASELINE_FILE_PATH,
  checkArchitecture,
  contractsOf,
  moduleConnections,
  needsConnections,
  parseBaseline,
  PROTECTED_FILES,
  uncheckedPaths,
  type Architecture,
  type CheckResult,
  type FileMap,
  type ProjectGraph,
  type ProtectedContents,
  type ScanCache,
  type Violation,
} from "@voxium/core";
import type { CallModel } from "./advisory";
import { ask, fence, line, list, UNTRUSTED } from "./ai";
import { graphWithUnread, parseArch, unreadPaths } from "./analysis";
import { code, plain } from "./markdown";

/*
 * Paying down accepted debt with AI. Someone picks rules with known issues on the drift page; Voxium sends up to
 * MAX_PAYDOWN of those violations and the files they are in to a model, which answers with exact edits to those files
 * only. Voxium applies them, checks the whole branch again by its own rules, and keeps a file's edits only when they
 * remove known issues and add no rule break, no unread code and no new hidden import. What is kept goes into one pull
 * request on PAYDOWN_BRANCH, with the paid ids taken out of the baseline. Nothing is merged: a person reviews it.
 */

export const PAYDOWN_BRANCH = "voxium/pay-down-debt";
/** The most known issues one run asks about, in at most MAX_FILES files. */
export const MAX_PAYDOWN = 10;
export const MAX_FILES = 8;
/** A file larger than this is not sent, so its issues are left for a person. */
export const MAX_FILE_CHARS = 30_000;
const MAX_TOTAL_CHARS = 120_000;
const MAX_EDITS = 60;
const MAX_FIND = 4_000;
const MAX_REPLACE = 12_000;
const MAX_NOTE = 400;
/** Characters that make code read differently from how it runs (Trojan Source). An edit may not add them. */
const BIDI = /[‪-‮⁦-⁩]/g;

/** What the branch is checked against, read once and reused for every trial of the edits. */
export interface DebtContext {
  arch: Architecture;
  archText: string;
  baseline: string[];
  baselineText: string | null;
  files: FileMap;
  treePaths: string[];
  unread: string[];
  scans: ScanCache;
  graph: ProjectGraph;
  result: CheckResult;
}

export type Read<T> = { ok: true; value: T } | { ok: false; reason: string };

/** The check as change-pr runs it: an accepted cycle is judged against the branch itself. */
function evaluate(arch: Architecture, graph: ProjectGraph, baseline: string[]): CheckResult {
  const res = checkArchitecture(arch, graph, { baseline });
  return needsConnections(res) ? checkArchitecture(arch, graph, { baseline, connections: moduleConnections(arch, graph) }) : res;
}

/** The default branch as the check sees it, or why debt cannot be paid down on it. */
export function readDebt(files: FileMap, treePaths: string[], protectedFiles: ProtectedContents): Read<DebtContext> {
  const archText = protectedFiles[ARCH_FILE_PATH];
  const arch = parseArch(archText);
  if (!arch || !archText) return { ok: false, reason: "Voxium is not set up on the default branch, or its rules are invalid." };
  const baselineText = protectedFiles[BASELINE_FILE_PATH] ?? null;
  const baseline = parseBaseline(baselineText);
  if (!baseline) return { ok: false, reason: "voxium/baseline.json cannot be read, so there is no known debt to pay down." };
  const unread = unreadPaths(treePaths, files);
  const scans: ScanCache = new Map();
  const graph = graphWithUnread(files, unread, treePaths, arch, undefined, scans);
  const unchecked = uncheckedPaths(graph, [...unread, ...graph.unparsed.map((u) => u.file)], arch.ignore);
  if (unchecked.length) return { ok: false, reason: `Some code could not be read (${unchecked.slice(0, 3).join(", ")}), so a fix could not be checked.` };
  return { ok: true, value: { arch, archText, baseline, baselineText, files, treePaths, unread, scans, graph, result: evaluate(arch, graph, baseline) } };
}

/** Known issues of the branch: accepted as debt, not excepted. */
export const debtOf = (ctx: DebtContext): Violation[] => ctx.result.violations.filter((v) => v.baseline && !v.excepted);

/** Files a fix may never edit: Voxium's own, and the contracts, which other services depend on. */
function editable(ctx: DebtContext, file: string): boolean {
  if ((PROTECTED_FILES as readonly string[]).includes(file) || file.startsWith("voxium/")) return false;
  if (contractsOf(ctx.archText).some((c) => c.path === file)) return false;
  return typeof ctx.files[file] === "string" && ctx.files[file].length <= MAX_FILE_CHARS;
}

/**
 * The known issues to ask about: of the chosen rules, in files that can be sent and edited, at most MAX_PAYDOWN in at
 * most MAX_FILES files, in the order the check lists them. `skipped` counts those left out for size or kind of file,
 * `more` those left for another run.
 */
export function chooseDebt(ctx: DebtContext, ruleIds: string[]): { chosen: Violation[]; skipped: number; more: number } {
  const want = new Set(ruleIds);
  const files = new Set<string>();
  const chosen: Violation[] = [];
  let skipped = 0;
  let more = 0;
  let size = 0;
  for (const v of debtOf(ctx)) {
    if (!want.has(v.ruleId)) continue;
    if (!editable(ctx, v.file)) {
      skipped++;
      continue;
    }
    const extra = files.has(v.file) ? 0 : ctx.files[v.file].length;
    if (chosen.length >= MAX_PAYDOWN || (!files.has(v.file) && files.size >= MAX_FILES) || size + extra > MAX_TOTAL_CHARS) {
      more++;
      continue;
    }
    files.add(v.file);
    size += extra;
    chosen.push(v);
  }
  return { chosen, skipped, more };
}

const SYSTEM = [
  "You pay down architecture debt: violations of a repository's rules that were accepted earlier and should now be fixed.",
  "For each violation, change the code of the files you are given so that it follows the rule, keeping what the code does. Prefer the smallest change: import through a module's entry, move a helper into the file that uses it, pass a value in as a parameter instead of importing it.",
  "You may only edit the files you are given. Each edit replaces text that occurs exactly once in its file, as it is after the edits before it; copy that text exactly, with enough lines around it to be unique. Never create, delete or rename files.",
  "Never weaken, remove or except a rule, never silence the check, never load modules in a way that hides which (such as import() of a variable), and never add code unrelated to the violations.",
  "When a violation cannot be fixed inside the files you have, leave it alone and say why in its result. Say in each result what you changed, in one sentence.",
  UNTRUSTED,
].join(" ");

/** The request: the rules, the violations as Voxium states them, and the files, all fenced as data. */
export function paydownRequest(ctx: DebtContext, chosen: Violation[], nonce: string): { system: string; user: string; schema: Record<string, unknown> } {
  const files = [...new Set(chosen.map((v) => v.file))];
  const rules = ctx.arch.rules.filter((r) => chosen.some((v) => v.ruleId === r.id));
  const shape = { modules: Object.fromEntries(Object.entries(ctx.arch.modules).map(([n, m]) => [n, { paths: m.paths }])), layers: ctx.arch.layers, rules };
  const listed = chosen.map((v, i) => `V${i + 1}: rule ${v.ruleId} in ${v.file}${v.line ? ` at line ${v.line}` : ""}. ${v.message} Voxium's hint: ${v.fix}`);
  return {
    system: SYSTEM,
    user: [
      `The modules, layers (top to bottom; a module may import itself and modules below it) and the rules concerned:\n${fence("rules", nonce, JSON.stringify(shape, null, 2))}`,
      `The violations:\n${fence("violations", nonce, listed.join("\n"))}`,
      `The files you may edit:\n${files.map((f) => fence("file", nonce, `path: ${f}\n${ctx.files[f]}`)).join("\n")}`,
    ].join("\n\n"),
    schema: {
      type: "object",
      properties: {
        edits: {
          type: "array",
          items: {
            type: "object",
            properties: { file: { type: "string", enum: files }, find: { type: "string" }, replace: { type: "string" } },
            required: ["file", "find", "replace"],
            additionalProperties: false,
          },
        },
        results: {
          type: "array",
          items: {
            type: "object",
            properties: { violation: { type: "string", enum: chosen.map((_, i) => `V${i + 1}`) }, fixed: { type: "boolean" }, note: { type: "string" } },
            required: ["violation", "fixed", "note"],
            additionalProperties: false,
          },
        },
      },
      required: ["edits", "results"],
      additionalProperties: false,
    },
  };
}

export interface Edit {
  file: string;
  find: string;
  replace: string;
}

/**
 * The files the edits make, each from its text on the branch. An edit applies only when its text occurs exactly once at
 * that point; a file with any edit that does not apply, or that would gain characters that hide what code does, is left
 * out whole, never half changed.
 */
export function applyEdits(files: FileMap, allowed: ReadonlySet<string>, edits: Edit[]): { changed: Record<string, string>; failed: string[] } {
  const text = new Map<string, string>();
  const failed = new Set<string>();
  for (const e of edits.slice(0, MAX_EDITS)) {
    if (!allowed.has(e.file) || failed.has(e.file)) continue;
    const now = text.get(e.file) ?? files[e.file];
    const at = e.find ? now.indexOf(e.find) : -1;
    if (at < 0 || now.indexOf(e.find, at + 1) >= 0 || e.find.length > MAX_FIND || e.replace.length > MAX_REPLACE) {
      failed.add(e.file);
      continue;
    }
    text.set(e.file, now.slice(0, at) + e.replace + now.slice(at + e.find.length));
  }
  const changed: Record<string, string> = {};
  for (const [file, t] of text) {
    const bidi = (s: string) => s.match(BIDI)?.length ?? 0;
    if (failed.has(file)) continue;
    if (bidi(t) > bidi(files[file])) failed.add(file);
    else if (t !== files[file]) changed[file] = t;
  }
  return { changed, failed: [...failed].sort() };
}

/** What a set of changed files does to the check. */
export interface Trial {
  /** Known issues that are gone. */
  paid: Violation[];
  /** Rule breaks there were not before, of any severity. */
  added: Violation[];
  /** Changed files that can no longer be read, or that load more modules in ways that cannot be told. */
  broken: string[];
  result: CheckResult;
}

/**
 * Whether every load of a file that cannot be told from the code (OPAQUE01) is on a line that held one before, word for
 * word, so an edit can move or drop one but never add or swap one: a count alone would let one load stand in for another.
 */
function sameHiddenLoads(before: ProjectGraph, was: string, after: ProjectGraph, now: string, file: string): boolean {
  const lines = (g: ProjectGraph, text: string) => {
    const all = text.split("\n");
    return g.opaque.filter((o) => o.file === file).map((o) => `${o.kind}\0${(all[o.line - 1] ?? "").trim()}`);
  };
  const old = lines(before, was);
  for (const l of lines(after, now)) {
    const i = old.indexOf(l);
    if (i < 0) return false;
    old.splice(i, 1);
  }
  return true;
}

export function tryChange(ctx: DebtContext, changed: Record<string, string>, targets: Violation[]): Trial {
  const files = { ...ctx.files, ...changed };
  const graph = graphWithUnread(files, ctx.unread, ctx.treePaths, ctx.arch, undefined, ctx.scans);
  const broken = Object.keys(changed).filter((f) => graph.unparsed.some((u) => u.file === f) || !sameHiddenLoads(ctx.graph, ctx.files[f], graph, changed[f], f));
  const result = evaluate(ctx.arch, graph, ctx.baseline);
  const before = new Set(ctx.result.violations.map((v) => v.id));
  const now = new Set(result.violations.map((v) => v.id));
  return {
    paid: targets.filter((v) => !now.has(v.id)),
    added: result.violations.filter((v) => !v.excepted && !before.has(v.id)),
    broken,
    result,
  };
}

/**
 * The edits to keep: file by file, a file joins only when, together with those kept before it, more known issues are
 * gone and nothing new breaks. Each file that is left out says why.
 */
export function keepEdits(ctx: DebtContext, changed: Record<string, string>, targets: Violation[]): { kept: Record<string, string>; trial: Trial | null; dropped: Array<{ file: string; why: string }> } {
  const kept: Record<string, string> = {};
  const dropped: Array<{ file: string; why: string }> = [];
  let trial: Trial | null = null;
  for (const file of Object.keys(changed).sort()) {
    const next = tryChange(ctx, { ...kept, [file]: changed[file] }, targets);
    if (next.broken.length) dropped.push({ file, why: "Voxium could no longer read it fully, or it would load code in a way that cannot be checked" });
    else if (next.added.length) dropped.push({ file, why: `it would break ${next.added[0].ruleId}${next.added.length > 1 ? ` and ${next.added.length - 1} more` : ""}: ${next.added[0].message.replace(/\.+$/, "")}` });
    else if (next.paid.length <= (trial?.paid.length ?? 0)) dropped.push({ file, why: "it removes no known issue" });
    else {
      kept[file] = changed[file];
      trial = next;
    }
  }
  return { kept, trial, dropped };
}

/**
 * The baseline without the ids of the paid known issues, in the format the CLI writes. An id stays while any violation
 * left still has it, as its own or as the id it is accepted under.
 */
export function paidBaseline(ctx: DebtContext, trial: Trial): string {
  const still = new Set(trial.result.violations.flatMap((v) => [v.id, ...(v.acceptedAs ? [v.acceptedAs] : [])]));
  const gone = new Set(trial.paid.flatMap((v) => [v.id, ...(v.acceptedAs ? [v.acceptedAs] : [])]).filter((id) => !still.has(id)));
  return `${JSON.stringify({ violations: [...new Set(ctx.baseline.filter((id) => !gone.has(id)))].sort() }, null, 2)}\n`;
}

export interface PaydownPlan {
  /** The files of the pull request: the edited code and the baseline. */
  files: Record<string, string>;
  paid: Array<{ violation: Violation; note: string }>;
  left: Array<{ violation: Violation; why: string }>;
  dropped: Array<{ file: string; why: string }>;
}

/** Ask the model for the fixes and keep those the check confirms. Never throws for what the model says. */
export async function planPaydown(ctx: DebtContext, chosen: Violation[], call: CallModel, nonce: string = crypto.randomUUID()): Promise<Read<PaydownPlan>> {
  if (!chosen.length) return { ok: false, reason: "None of those known issues are in a file Voxium can send and change." };
  const answer = await ask(call, paydownRequest(ctx, chosen, nonce));
  if (!answer.ok) return answer;
  const files = new Set(chosen.map((v) => v.file));
  const edits = list(answer.value.edits, MAX_EDITS, (e): Edit | null =>
    typeof e.file === "string" && typeof e.find === "string" && typeof e.replace === "string" ? { file: e.file, find: e.find, replace: e.replace } : null,
  );
  const notes = new Map<number, string>();
  list(answer.value.results, chosen.length, (r) => {
    const m = typeof r.violation === "string" ? /^V(\d{1,2})$/.exec(r.violation) : null;
    const i = m ? Number(m[1]) - 1 : -1;
    if (i >= 0 && i < chosen.length && !notes.has(i)) notes.set(i, line(r.note, MAX_NOTE));
    return null;
  });
  const { changed, failed } = applyEdits(ctx.files, files, edits);
  const { kept, trial, dropped } = keepEdits(ctx, changed, chosen);
  for (const file of failed) dropped.push({ file, why: "an edit the model gave did not match the file exactly once" });
  const paidIds = new Set(trial?.paid.map((v) => v.id) ?? []);
  const why = (i: number, v: Violation) => {
    const d = dropped.find((x) => x.file === v.file);
    if (d) return `The change to ${v.file} was left out: ${d.why}.`;
    return notes.get(i) || "The model did not fix it.";
  };
  const plan: PaydownPlan = {
    files: trial ? { ...kept, [BASELINE_FILE_PATH]: paidBaseline(ctx, trial) } : {},
    paid: chosen.flatMap((v, i) => (paidIds.has(v.id) ? [{ violation: v, note: notes.get(i) ?? "" }] : [])),
    left: chosen.flatMap((v, i) => (paidIds.has(v.id) ? [] : [{ violation: v, why: why(i, v) }])),
    dropped,
  };
  if (!plan.paid.length) return { ok: false, reason: `No fix held up when Voxium checked it${plan.left[0] ? `: ${plan.left[0].why}` : "."}` };
  return { ok: true, value: plan };
}

/** The description of the pull request. */
export function paydownPrBody(plan: PaydownPlan, model: string, skipped: number, more: number): string {
  const where = (v: Violation) => code(v.line ? `${v.file}:${v.line}` : v.file);
  const files = Object.keys(plan.files).filter((f) => f !== BASELINE_FILE_PATH);
  return [
    `Pays down ${plan.paid.length} known issue${plan.paid.length === 1 ? "" : "s"} that were accepted as debt, in ${files.length} file${files.length === 1 ? "" : "s"}, and takes ${plan.paid.length === 1 ? "it" : "them"} out of ${code(BASELINE_FILE_PATH)}.`,
    "",
    "### Paid",
    "",
    ...plan.paid.map((p) => `* ${code(p.violation.ruleId)} in ${where(p.violation)}${p.note ? `: ${plain(p.note)}` : ""}`),
    ...(plan.left.length ? ["", "### Not fixed", "", ...plan.left.map((l) => `* ${code(l.violation.ruleId)} in ${where(l.violation)}: ${plain(l.why)}`)] : []),
    ...(skipped ? ["", `${skipped} known issue${skipped === 1 ? " was" : "s were"} not sent, in files that are too large or that a fix may not change.`] : []),
    ...(more ? ["", `${more} more known issue${more === 1 ? "" : "s"} of these rules can be paid down in another run.`] : []),
    "",
    `_The changes were written by ${model}. Voxium checked the whole branch by its rules with them: every change removes a known issue, breaks no rule, and leaves the code readable. It did not build, type-check or run the code. Review it like any pull request and let your tests run._`,
  ].join("\n");
}
