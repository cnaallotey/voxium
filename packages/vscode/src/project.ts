/**
 * One workspace folder with a voxium/architecture.json: its rules, its files as saved on disk, the unsaved text of open
 * editors, and the check of both. No VS Code here, so it is tested on a folder on disk.
 */
import {
  ARCH_FILE_PATH,
  BASELINE_FILE_PATH,
  EXPIRED_RULE,
  buildGraphFromFiles,
  checkArchitecture,
  checkImport,
  isConfigPath,
  isSourcePath,
  unparsedFiles,
  type Architecture,
  type CheckResult,
  type Exception,
  type FileMap,
  type ProjectGraph,
  type ScanCache,
} from "@voxium/core";
import { loadArchitecture, loadBaseline, readIfExists, readProjectFiles } from "@voxium/core/node";
import { savedIds, toFindings, unreadFindings, type Finding } from "./findings.js";

export interface CheckOptions {
  /** Show violations accepted in voxium/baseline.json, as information. */
  showAccepted?: boolean;
}

export interface Report {
  /** Everything to show, sorted by file and line. */
  findings: Finding[];
  /** How many files the check read. */
  checked: number;
}

interface Checked {
  graph: ProjectGraph;
  result: CheckResult;
}

export class Project {
  arch!: Architecture;
  baseline: string[] = [];
  /** Source and config files as saved, by repo relative path: what `voxium check` and CI read. */
  private disk: FileMap = {};
  /** Unsaved text of open editors that differs from the disk. */
  private open = new Map<string, string>();
  /** What reading each file found, so a keystroke rereads only the file it changed. */
  private scans: ScanCache = new Map();
  private saved: (Checked & { ids: Set<string> }) | null = null;

  constructor(readonly root: string) {}

  /** Read the rules and the files. Throws with the reason when voxium/architecture.json is missing or invalid. */
  static load(root: string): Project {
    const p = new Project(root);
    p.reload();
    return p;
  }

  /** Read the rules, the baseline and every file again, keeping the unsaved text of open editors. */
  reload(): void {
    this.arch = loadArchitecture(this.root);
    this.baseline = loadBaseline(this.root);
    this.disk = readProjectFiles(this.root);
    for (const [rel, text] of this.open) if (!Object.hasOwn(this.disk, rel) || this.disk[rel] === text) this.open.delete(rel);
    this.saved = null;
  }

  /** The files that change what Voxium reports: the rules, and the baseline. Either changing means a reload. */
  static isRulesFile(rel: string): boolean {
    return rel === ARCH_FILE_PATH || rel === BASELINE_FILE_PATH;
  }

  /** Whether the check reads this file. New files are learned by a reload, which asks git what counts. */
  knows(rel: string): boolean {
    return Object.hasOwn(this.disk, rel);
  }

  /** A file of the check that kind of file, so a new one of them is worth a reload. */
  static mayMatter(rel: string): boolean {
    return isSourcePath(rel) || isConfigPath(rel);
  }

  /** The text the check reads for a file: the unsaved text when there is some, else the saved. */
  text(rel: string): string | undefined {
    return this.open.get(rel) ?? (Object.hasOwn(this.disk, rel) ? this.disk[rel] : undefined);
  }

  /** A known file changed or was deleted on disk. Returns whether the check has to run again. */
  setDisk(rel: string, content: string | null): boolean {
    if (!this.knows(rel)) return false;
    if (content === null) {
      delete this.disk[rel];
      this.open.delete(rel);
    } else {
      if (this.disk[rel] === content) return false;
      this.disk[rel] = content;
      if (this.open.get(rel) === content) this.open.delete(rel);
    }
    this.saved = null;
    return true;
  }

  /** The text of an open editor, or undefined once it is saved, reverted or closed. Returns whether it changed anything. */
  setOpen(rel: string, text: string | undefined): boolean {
    if (!this.knows(rel)) return false;
    const before = this.open.get(rel);
    if (text === undefined || text === this.disk[rel]) this.open.delete(rel);
    else this.open.set(rel, text);
    return before !== this.open.get(rel);
  }

  hasUnsaved(): boolean {
    return this.open.size > 0;
  }

  private build(files: FileMap): Checked {
    const graph = buildGraphFromFiles(files, { aliases: this.arch.aliases, modules: this.arch.modules, scans: this.scans });
    return { graph, result: checkArchitecture(this.arch, graph, { baseline: this.baseline }) };
  }

  /**
   * Check the files with the unsaved text of open editors, as `voxium check` would once they are saved. A violation the
   * saved files do not have is fresh; a fresh import gets the answer of check_import, with the entry files to import
   * instead when it reaches into a module's insides.
   */
  check(opts: CheckOptions = {}): Report {
    if (!this.saved) {
      const saved = this.build(this.disk);
      this.saved = { ...saved, ids: savedIds(saved.result.violations) };
    }
    const unsaved = this.open.size > 0;
    const live = unsaved ? { ...this.disk, ...Object.fromEntries(this.open) } : this.disk;
    const { graph, result } = unsaved ? this.build(live) : this.saved;
    const findings = toFindings(result.violations, { showAccepted: opts.showAccepted, saved: unsaved ? this.saved.ids : undefined });
    for (const f of findings) {
      if (!f.fresh || !f.onLine || !this.open.has(f.file)) continue;
      const edge = graph.edges.find((e) => e.from === f.file && e.line === f.line + 1);
      const target = edge?.to ?? edge?.pkg;
      if (!target) continue;
      const answer = checkImport({ arch: this.arch, files: live, baseline: this.baseline }, f.file, target);
      if (answer.useInstead?.length) f.useInstead = answer.useInstead;
    }
    findings.push(...unreadFindings(unparsedFiles(graph, this.arch.ignore)), ...this.expired(result.expiredExceptions));
    return { findings, checked: graph.files.length };
  }

  /** Expired exceptions fail `voxium check`, so they show on voxium/architecture.json at the exception. */
  private expired(list: readonly Exception[]): Finding[] {
    const rules = list.length ? (readIfExists(this.root, ARCH_FILE_PATH) ?? "") : "";
    return list.map((e) => {
      const at = rules.indexOf(`"expires": "${e.expires}"`);
      return {
        id: `${EXPIRED_RULE}:${e.rule}:${e.file}`,
        file: ARCH_FILE_PATH,
        line: at < 0 ? 0 : rules.slice(0, at).split("\n").length - 1,
        onLine: at >= 0,
        rule: EXPIRED_RULE,
        severity: "block" as const,
        level: "error" as const,
        message: `The exception to ${e.rule} for ${e.file} expired on ${e.expires}, so the rule applies there again.`,
        fix: "Fix the violations it covered, or ask a Team Leader to renew it through a proposal.",
        why: e.reason,
        accepted: false,
        fresh: false,
      };
    });
  }
}
