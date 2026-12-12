/**
 * What the editor shows, worked out from what the engine found. No VS Code here, so it is tested without an editor:
 * the extension only turns each finding into a Diagnostic.
 */
import { UNREAD_RULE, type Severity, type Violation } from "@voxium/core";

/** How loud a finding is: a blocking rule is an error, a warning rule a warning, accepted debt only information. */
export type Level = "error" | "warning" | "information";

export interface Finding {
  /** The violation's id, stable while the import it is about stays, wherever its line moves. */
  id: string;
  /** Repo relative posix path of the file it is in. */
  file: string;
  /** Line of the import, counting from 0. The first line when the finding is about the whole file. */
  line: number;
  /** Whether the finding is about one line, or about the file as a whole. */
  onLine: boolean;
  /** The rule id, such as LAYER01. */
  rule: string;
  severity: Severity;
  level: Level;
  message: string;
  fix: string;
  /** The rule's reason, from voxium/architecture.json. */
  why: string;
  /** Accepted in voxium/baseline.json. */
  accepted: boolean;
  /** Not in the saved files: an unsaved edit makes it, most often an import just typed. */
  fresh: boolean;
  /** For a fresh import into a module's insides: the module's entry files to import instead. */
  useInstead?: string[];
}

export function levelOf(severity: Severity, accepted = false): Level {
  if (accepted) return "information";
  return severity === "block" ? "error" : "warning";
}

export interface FindingOptions {
  /** Show violations accepted in the baseline, as information. Hidden by default, as `voxium check` passes them. */
  showAccepted?: boolean;
  /**
   * The ids of the violations in the saved files. When given, a violation not among them is fresh. Left out when there
   * are no unsaved changes, so nothing is.
   */
  saved?: ReadonlySet<string>;
}

/** The violations to show, as findings, sorted by file and line. Excepted ones are never shown: a Team Leader allowed them. */
export function toFindings(violations: readonly Violation[], opts: FindingOptions = {}): Finding[] {
  const out: Finding[] = [];
  for (const v of violations) {
    if (v.excepted) continue;
    const accepted = !!v.baseline;
    if (accepted && !opts.showAccepted) continue;
    const onLine = typeof v.line === "number" && v.line > 0;
    out.push({
      id: v.id,
      file: v.file,
      line: onLine ? v.line! - 1 : 0,
      onLine,
      rule: v.ruleId,
      severity: v.severity,
      level: levelOf(v.severity, accepted),
      message: v.message,
      fix: v.fix,
      why: v.rationale,
      accepted,
      fresh: !accepted && !!opts.saved && !opts.saved.has(v.id),
    });
  }
  return out.sort((a, b) => (a.file === b.file ? a.line - b.line || a.rule.localeCompare(b.rule) : a.file < b.file ? -1 : 1));
}

/** The ids that count as known in the saved files: those shown, so accepted and excepted ones never turn fresh. */
export function savedIds(violations: readonly Violation[]): Set<string> {
  return new Set(violations.filter((v) => !v.excepted && !v.baseline).map((v) => v.id));
}

/** Files whose code cannot be read to its end. What they import is unknown, so the check cannot vouch for them. */
export function unreadFindings(unparsed: ReadonlyArray<{ file: string; reason: string }>): Finding[] {
  return unparsed.map((u) => ({
    id: `${UNREAD_RULE}:${u.file}`,
    file: u.file,
    line: 0,
    onLine: false,
    rule: UNREAD_RULE,
    severity: "block" as const,
    level: "error" as const,
    message: `Voxium cannot read this file to its end, so what it imports is not known: ${u.reason}`,
    fix: "Fix the syntax so the file parses, or add it to ignore in voxium/architecture.json through a proposal.",
    why: "What cannot be read cannot be checked, so an unread file fails the check.",
    accepted: false,
    fresh: false,
  }));
}

/** The text of a diagnostic: the message on the first line, then why and how to fix it. */
export function formatMessage(f: Finding): string {
  const lead = f.accepted ? "Accepted debt: " : f.fresh ? "New import breaks a rule: " : "";
  const lines = [`${lead}${f.message}`];
  if (f.why) lines.push(`Why: ${f.why}`);
  if (f.fix) lines.push(`Fix: ${f.fix}`);
  if (f.useInstead?.length) lines.push(`Import instead: ${f.useInstead.join(", ")}`);
  return lines.join("\n");
}

export function byFile(findings: readonly Finding[]): Map<string, Finding[]> {
  const out = new Map<string, Finding[]>();
  for (const f of findings) {
    const list = out.get(f.file);
    if (list) list.push(f);
    else out.set(f.file, [f]);
  }
  return out;
}

/** Counts for the status bar and the summary of "Voxium: Check workspace". */
export function summarize(findings: readonly Finding[]): { errors: number; warnings: number; files: number } {
  let errors = 0;
  let warnings = 0;
  for (const f of findings) {
    if (f.level === "error") errors++;
    else if (f.level === "warning") warnings++;
  }
  return { errors, warnings, files: new Set(findings.map((f) => f.file)).size };
}

export function summaryText(findings: readonly Finding[]): string {
  const { errors, warnings, files } = summarize(findings);
  if (!errors && !warnings) return "No architecture violations.";
  const parts = [errors && `${errors} blocking`, warnings && `${warnings} warning${warnings === 1 ? "" : "s"}`].filter(Boolean);
  return `${parts.join(" and ")} in ${files} file${files === 1 ? "" : "s"}.`;
}

/** Columns [start, end) of the part of a line to underline: the quoted module name when there is one, else the code. */
export function importRange(lineText: string): { start: number; end: number } {
  const quoted = /(["'`])([^"'`\n]+)\1/.exec(lineText);
  if (quoted) return { start: quoted.index + 1, end: quoted.index + 1 + quoted[2].length };
  const start = lineText.length - lineText.trimStart().length;
  const end = lineText.trimEnd().length;
  return end > start ? { start, end } : { start: 0, end: lineText.length };
}

const TS_EXT = /\.(?:[cm]?tsx?|[cm]?jsx?)$/;

/**
 * The module name to write in `from` for an import of `to` from `from`, both repo relative. Keeps the style of the
 * name it replaces: with an ending such as .js when that had one (as ESM TypeScript writes it), without when it had none.
 */
export function relativeSpecifier(from: string, to: string, previous: string): string {
  const fromDir = from.split("/").slice(0, -1);
  const target = to.split("/");
  let common = 0;
  while (common < fromDir.length && common < target.length - 1 && fromDir[common] === target[common]) common++;
  const up = fromDir.length - common;
  let rel = [...Array(up).fill(".."), ...target.slice(common)].join("/");
  if (!up) rel = `./${rel}`;
  const prevExt = /\.[cm]?[jt]sx?$/.exec(previous)?.[0];
  if (!prevExt) return rel.replace(TS_EXT, "").replace(/\/index$/, "");
  if (prevExt.includes("t")) return rel;
  // ESM TypeScript names a .ts file by its output: .ts and .tsx as .js, .mts as .mjs, .cts as .cjs.
  const ts = /\.([cm]?)tsx?$/.exec(to);
  return ts ? rel.replace(TS_EXT, `.${ts[1]}js`) : rel;
}
