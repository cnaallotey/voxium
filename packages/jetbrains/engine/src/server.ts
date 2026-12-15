/**
 * What the JetBrains plugin asks the engine, and the answers. It is the engine of the VS Code extension, so both editors
 * show the same violations in the same words: this file only turns them into messages the plugin can draw without
 * knowing the rules. No stdio here, so it is tested without a process.
 */
import fs from "node:fs";
import path from "node:path";
import {
  ARCH_FILE_PATH,
  IGNORE_DIRS,
  Project,
  formatMessage,
  importRange,
  layerOrder,
  relativeSpecifier,
  summarize,
  summaryText,
  type Finding,
  type Level,
} from "../../../vscode/src/engine.js";

/** Goes up when a message changes in a way an older plugin cannot read. */
export const PROTOCOL = 1;

/** Rules whose violations the layer order explains. */
const LAYER_TYPES = new Set(["layers", "deny_dependency", "no_cycles"]);

export interface RootRequest {
  /** Absolute path of a folder with a voxium/architecture.json. */
  root: string;
  /** The unsaved text of every editor with unsaved changes, by repo relative path. */
  open?: Record<string, string>;
  /** Repo relative paths of files and folders that changed, appeared or went away on disk since the last request. */
  changed?: string[];
}

export interface CheckRequest {
  type: "check";
  id: number;
  roots: RootRequest[];
  showAccepted?: boolean;
  /** Read the rules and every file again. */
  reload?: boolean;
}

export interface LayersRequest {
  type: "layers";
  id: number;
  root: string;
  /** Repo relative path of the file to explain, or none for the order alone. */
  file?: string;
}

export type Request = CheckRequest | LayersRequest;

/** A finding as the plugin draws it. Lines and columns count from 0. */
export interface Shown {
  file: string;
  line: number;
  start: number;
  end: number;
  /** The rule id, or an empty string when the rules themselves cannot be read. */
  rule: string;
  level: Level;
  /** What is wrong, why and how to fix it, one per line. */
  text: string;
  /** Whether the rule is in voxium/architecture.json, so that it can be opened there. */
  inRules: boolean;
  /** The layer order in words, for a violation it explains. */
  layers?: string;
  /** Module names to write instead of the one at start to end. */
  replace: string[];
}

export interface RootReport {
  root: string;
  /** Why the rules could not be read or the check failed, when they could not. */
  error: string | null;
  findings: Shown[];
}

export type Reply =
  | { type: "hello"; protocol: number }
  | { type: "report"; id: number; roots: RootReport[]; errors: number; warnings: number; summary: string }
  /** A newer request came before this one was checked. */
  | { type: "superseded"; id: number }
  | { type: "layers"; id: number; text: string }
  /** The request could not be answered. */
  | { type: "failed"; id: number; error: string };

interface Entry {
  project: Project | null;
  error: string | null;
  /** The files handed over with unsaved text last time. */
  open: Set<string>;
  /** Read everything again before the next check. */
  stale: boolean;
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

export class Server {
  private entries = new Map<string, Entry>();
  /** What to bring up to date before the latest check, by root. Kept when a check is superseded. */
  private pending: CheckRequest | null = null;

  constructor(private readonly send: (reply: Reply) => void) {}

  /** Take in a request. A check waits for flush(), so that of several that came at once only the last one runs. */
  receive(request: Request): void {
    if (request.type === "layers") {
      this.answer(request.id, () => this.send({ type: "layers", id: request.id, text: this.layers(request) }));
      return;
    }
    if (request.type !== "check") throw new Error(`Unknown request ${JSON.stringify((request as { type?: unknown }).type)}.`);
    this.noteChanges(request);
    if (this.pending) this.send({ type: "superseded", id: this.pending.id });
    this.pending = request;
  }

  /** Run the check that waits, if any. */
  flush(): void {
    const request = this.pending;
    if (!request) return;
    this.pending = null;
    this.answer(request.id, () => this.check(request));
  }

  private answer(id: number, run: () => void): void {
    try {
      run();
    } catch (err) {
      this.send({ type: "failed", id, error: messageOf(err) });
    }
  }

  private entry(root: string): Entry {
    let e = this.entries.get(root);
    if (!e) this.entries.set(root, (e = { project: null, error: null, open: new Set(), stale: true }));
    return e;
  }

  /** Forget the folders that are no longer asked about, and bring the files of the others up to date. */
  private noteChanges(request: CheckRequest): void {
    const roots = new Set(request.roots.map((r) => r.root));
    for (const root of [...this.entries.keys()]) if (!roots.has(root)) this.entries.delete(root);
    for (const r of request.roots) {
      const e = this.entry(r.root);
      if (request.reload) e.stale = true;
      for (const rel of r.changed ?? []) {
        if (e.stale) break;
        try {
          e.stale = this.changed(r.root, e, rel);
        } catch {
          // It went away or cannot be read: reading the project again says what is so.
          e.stale = true;
        }
      }
    }
  }

  /** Take in one path that changed on disk. Returns whether the project has to be read again. */
  private changed(root: string, e: Entry, rel: string): boolean {
    if (rel.split("/").some((part) => IGNORE_DIRS.has(part))) return false;
    if (Project.isRulesFile(rel)) return true;
    if (!e.project) return false;
    const abs = path.join(root, rel);
    const stat = fs.statSync(abs, { throwIfNoEntry: false });
    // A new or deleted file, or a whole folder: git decides what counts, so read the project again.
    if (!stat) return e.project.knows(rel) || !path.posix.extname(rel);
    if (stat.isDirectory()) return true;
    if (!e.project.knows(rel)) return Project.mayMatter(rel);
    e.project.setDisk(rel, fs.readFileSync(abs, "utf8"));
    return false;
  }

  private check(request: CheckRequest): void {
    const raw: Finding[] = [];
    const roots = request.roots.map((r): RootReport => {
      const e = this.entry(r.root);
      if (e.stale) this.reload(r.root, e);
      if (!e.project) return this.broken(r.root, e.error ?? "");
      for (const rel of e.open) if (!r.open || !Object.hasOwn(r.open, rel)) e.project.setOpen(rel, undefined);
      e.open = new Set(Object.keys(r.open ?? {}));
      for (const [rel, text] of Object.entries(r.open ?? {})) e.project.setOpen(rel, text);
      try {
        const { findings } = e.project.check({ showAccepted: request.showAccepted });
        raw.push(...findings);
        return { root: r.root, error: null, findings: this.shown(r.root, e.project, findings) };
      } catch (err) {
        return this.broken(r.root, `The check failed: ${messageOf(err)}`);
      }
    });
    const { errors, warnings } = summarize(raw);
    this.send({ type: "report", id: request.id, roots, errors, warnings, summary: summaryText(raw) });
  }

  private reload(root: string, e: Entry): void {
    e.stale = false;
    e.error = null;
    try {
      if (e.project) e.project.reload();
      else e.project = Project.load(root);
    } catch (err) {
      e.project = null;
      e.open.clear();
      e.error = messageOf(err);
    }
  }

  private broken(root: string, error: string): RootReport {
    const text = `Voxium cannot check this folder. ${error}`;
    return { root, error, findings: [{ file: ARCH_FILE_PATH, line: 0, start: 0, end: 1, rule: "", level: "error", text, inRules: false, replace: [] }] };
  }

  private shown(root: string, project: Project, findings: readonly Finding[]): Shown[] {
    const lines = new Map<string, string[]>();
    const orders = new Map<string, string>();
    const types = new Map(project.arch.rules.map((r) => [r.id, r.type as string]));
    const lineOf = (file: string, line: number) => {
      let split = lines.get(file);
      if (!split) lines.set(file, (split = (project.text(file) ?? readOr(path.join(root, file))).split(/\r\n|\r|\n/)));
      return split[line] ?? "";
    };
    return findings.map((f) => {
      const text = lineOf(f.file, f.line);
      const range = f.onLine ? importRange(text) : { start: 0, end: text.length };
      const type = types.get(f.rule);
      const out: Shown = { file: f.file, line: f.line, ...range, rule: f.rule, level: f.level, text: formatMessage(f), inRules: type !== undefined, replace: [] };
      if (f.onLine && f.useInstead) {
        const now = text.slice(range.start, range.end);
        // An entry that is a pattern names no one file to import.
        out.replace = f.useInstead.filter((t) => !/[*?{[]/.test(t)).slice(0, 3).map((t) => relativeSpecifier(f.file, t, now));
      }
      if (type && LAYER_TYPES.has(type)) {
        let order = orders.get(f.file);
        if (order === undefined) orders.set(f.file, (order = layerOrder(project.arch, f.file).text));
        out.layers = order;
      }
      return out;
    });
  }

  private layers(request: LayersRequest): string {
    const project = this.entries.get(request.root)?.project;
    if (!project) throw new Error(`No readable ${ARCH_FILE_PATH} in this project.`);
    return layerOrder(project.arch, request.file).text;
  }
}

function readOr(file: string): string {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}
