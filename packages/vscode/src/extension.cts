/**
 * The VS Code side of Voxium: diagnostics, hovers, quick fixes and commands, from what the engine finds. CommonJS, as
 * VS Code loads it; the engine is an ES module and comes in with a literal import(). The logic of what to show lives in
 * the engine and is tested there; this file only hands it to the editor.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import type * as Engine from "./engine.js";

type EngineModule = typeof Engine;

const SOURCE = "Voxium";
const RULES_DOCS = "https://voxium.clientra.tech/docs/rules";
/** Rules whose violations the layer order explains. */
const LAYER_TYPES = new Set(["layers", "deny_dependency", "no_cycles"]);
const RELOAD_DELAY = 1000;

interface Folder {
  folder: vscode.WorkspaceFolder;
  project: Engine.Project | null;
  /** Why the rules could not be read, when they could not. */
  error: string | null;
  findings: Engine.Finding[];
}

interface Located {
  entry: Folder;
  rel: string;
}

function settings() {
  const c = vscode.workspace.getConfiguration("voxium");
  return {
    checkOnType: c.get<boolean>("checkOnType", true),
    typingDelay: Math.max(50, c.get<number>("typingDelay", 400)),
    showAccepted: c.get<boolean>("showAcceptedDebt", false),
  };
}

const LEVELS: Record<Engine.Level, vscode.DiagnosticSeverity> = {
  error: vscode.DiagnosticSeverity.Error,
  warning: vscode.DiagnosticSeverity.Warning,
  information: vscode.DiagnosticSeverity.Information,
};

class Voxium implements vscode.CodeActionProvider, vscode.HoverProvider {
  private readonly diagnostics = vscode.languages.createDiagnosticCollection("voxium");
  private readonly status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  private folders = new Map<string, Folder>();
  /** What is shown in each file, by its URI, for quick fixes and hovers. */
  private shown = new Map<string, { entry: Folder; findings: Engine.Finding[] }>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private reloads = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly e: EngineModule) {}

  start(context: vscode.ExtensionContext): void {
    this.status.command = "voxium.checkWorkspace";
    const watcher = vscode.workspace.createFileSystemWatcher("**/*");
    context.subscriptions.push(
      this.diagnostics,
      this.status,
      watcher,
      { dispose: () => this.stopTimers() },
      watcher.onDidChange((uri) => this.diskChanged(uri, "change")),
      watcher.onDidCreate((uri) => this.diskChanged(uri, "create")),
      watcher.onDidDelete((uri) => this.diskChanged(uri, "delete")),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.loadFolders()),
      vscode.workspace.onDidChangeTextDocument((ev) => this.edited(ev.document)),
      vscode.workspace.onDidSaveTextDocument((doc) => this.saved(doc)),
      vscode.workspace.onDidCloseTextDocument((doc) => this.closed(doc)),
      vscode.workspace.onDidChangeConfiguration((ev) => ev.affectsConfiguration("voxium") && this.syncEditors()),
      vscode.commands.registerCommand("voxium.checkWorkspace", () => this.checkWorkspace()),
      vscode.commands.registerCommand("voxium.showLayerOrder", (uri?: vscode.Uri) => this.showLayerOrder(uri)),
      vscode.commands.registerCommand("voxium.openRule", (folder: vscode.Uri, rule: string) => this.openRule(folder, rule)),
      vscode.languages.registerCodeActionsProvider({ scheme: "file" }, this, { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }),
      vscode.languages.registerHoverProvider({ scheme: "file" }, this),
    );
    this.loadFolders();
  }

  private stopTimers(): void {
    clearTimeout(this.timer);
    for (const t of this.reloads.values()) clearTimeout(t);
  }

  // --- Folders and files ---

  /** Every workspace folder with a voxium/architecture.json gets a project. */
  private loadFolders(): void {
    this.folders.clear();
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      if (folder.uri.scheme !== "file" || !fs.existsSync(path.join(folder.uri.fsPath, this.e.ARCH_FILE_PATH))) continue;
      this.folders.set(folder.uri.toString(), this.load(folder));
    }
    this.syncEditors();
  }

  private load(folder: vscode.WorkspaceFolder): Folder {
    try {
      return { folder, project: this.e.Project.load(folder.uri.fsPath), error: null, findings: [] };
    } catch (err) {
      return { folder, project: null, error: (err as Error).message, findings: [] };
    }
  }

  /** Read the rules and files of a folder again; after an error, try loading it afresh. */
  private reload(entry: Folder): void {
    try {
      if (entry.project) entry.project.reload();
      else entry.project = this.e.Project.load(entry.folder.uri.fsPath);
      entry.error = null;
    } catch (err) {
      entry.project = null;
      entry.error = (err as Error).message;
      entry.findings = [];
    }
  }

  private reloadSoon(entry: Folder): void {
    const key = entry.folder.uri.toString();
    clearTimeout(this.reloads.get(key));
    this.reloads.set(
      key,
      setTimeout(() => {
        this.reloads.delete(key);
        this.reload(entry);
        this.syncEditors();
      }, RELOAD_DELAY),
    );
  }

  /** The workspace folder of a file and its repo relative path, when the folder has Voxium rules. */
  private locate(uri: vscode.Uri): Located | null {
    if (uri.scheme !== "file") return null;
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    const entry = folder && this.folders.get(folder.uri.toString());
    if (!entry) return null;
    const rel = path.relative(entry.folder.uri.fsPath, uri.fsPath).split(path.sep).join("/");
    return rel && !rel.startsWith("..") ? { entry, rel } : null;
  }

  /** Hand the engine the unsaved text of every open editor, as the settings say, and check. */
  private syncEditors(): void {
    const { checkOnType } = settings();
    for (const doc of vscode.workspace.textDocuments) {
      const at = this.locate(doc.uri);
      at?.entry.project?.setOpen(at.rel, checkOnType && doc.isDirty ? doc.getText() : undefined);
    }
    this.schedule(0);
  }

  private edited(doc: vscode.TextDocument): void {
    const at = this.locate(doc.uri);
    const { checkOnType, typingDelay } = settings();
    if (!at?.entry.project || !checkOnType) return;
    if (at.entry.project.setOpen(at.rel, doc.isDirty ? doc.getText() : undefined)) this.schedule(typingDelay);
  }

  private saved(doc: vscode.TextDocument): void {
    const at = this.locate(doc.uri);
    if (!at) return;
    if (this.e.Project.isRulesFile(at.rel)) {
      this.reload(at.entry);
      this.syncEditors();
      return;
    }
    const project = at.entry.project;
    if (!project) return;
    if (project.knows(at.rel)) {
      project.setDisk(at.rel, doc.getText());
      project.setOpen(at.rel, undefined);
      this.schedule(0);
    } else if (this.e.Project.mayMatter(at.rel)) this.reloadSoon(at.entry);
  }

  private closed(doc: vscode.TextDocument): void {
    const at = this.locate(doc.uri);
    if (at?.entry.project?.setOpen(at.rel, undefined)) this.schedule(0);
  }

  private diskChanged(uri: vscode.Uri, kind: "change" | "create" | "delete"): void {
    const at = this.locate(uri);
    if (!at) {
      // A folder that just got its rules.
      const folder = vscode.workspace.getWorkspaceFolder(uri);
      if (kind === "create" && folder && path.relative(folder.uri.fsPath, uri.fsPath).split(path.sep).join("/") === this.e.ARCH_FILE_PATH) this.loadFolders();
      return;
    }
    if (at.rel.split("/").some((part) => this.e.IGNORE_DIRS.has(part))) return;
    if (this.e.Project.isRulesFile(at.rel)) return this.reloadSoon(at.entry);
    const project = at.entry.project;
    if (!project) return;
    if (kind === "change") {
      if (!project.knows(at.rel)) return;
      fs.readFile(uri.fsPath, "utf8", (err, text) => {
        if (!err && project.setDisk(at.rel, text)) this.schedule(0);
      });
      return;
    }
    // A new or deleted file, or a whole folder: git decides what counts, so read the project again.
    if (kind === "delete" ? project.knows(at.rel) || !path.extname(at.rel) : this.e.Project.mayMatter(at.rel)) this.reloadSoon(at.entry);
  }

  // --- Checking and showing ---

  private schedule(delay: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.check(), delay);
  }

  private check(): void {
    const { showAccepted } = settings();
    for (const entry of this.folders.values()) {
      if (!entry.project) continue;
      try {
        entry.findings = entry.project.check({ showAccepted }).findings;
      } catch (err) {
        entry.findings = [];
        entry.error = `The check failed: ${(err as Error).message}`;
      }
    }
    this.publish();
  }

  private publish(): void {
    const all: Array<[vscode.Uri, vscode.Diagnostic[]]> = [];
    this.shown.clear();
    for (const entry of this.folders.values()) {
      if (entry.error) {
        const uri = vscode.Uri.joinPath(entry.folder.uri, this.e.ARCH_FILE_PATH);
        const d = new vscode.Diagnostic(new vscode.Range(0, 0, 0, 1), `Voxium cannot check this folder. ${entry.error}`, vscode.DiagnosticSeverity.Error);
        d.source = SOURCE;
        all.push([uri, [d]]);
      }
      for (const [file, findings] of this.e.byFile(entry.findings)) {
        const uri = vscode.Uri.joinPath(entry.folder.uri, file);
        const lines = this.linesOf(uri, entry, file);
        this.shown.set(uri.toString(), { entry, findings });
        all.push([uri, findings.map((f) => this.toDiagnostic(f, lines(f.line)))]);
      }
    }
    this.diagnostics.clear();
    this.diagnostics.set(all);
    this.updateStatus();
  }

  /** The text of a line of a file: from its editor when it is open, else from what the engine read. */
  private linesOf(uri: vscode.Uri, entry: Folder, file: string): (line: number) => string {
    const doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
    if (doc) return (line) => (line < doc.lineCount ? doc.lineAt(line).text : "");
    const text = entry.project?.text(file) ?? (file === this.e.ARCH_FILE_PATH ? readOr(uri.fsPath) : "");
    const split = text.split("\n");
    return (line) => split[line] ?? "";
  }

  private toDiagnostic(f: Engine.Finding, lineText: string): vscode.Diagnostic {
    const r = f.onLine ? this.e.importRange(lineText) : { start: 0, end: lineText.length };
    const d = new vscode.Diagnostic(new vscode.Range(f.line, r.start, f.line, Math.max(r.end, r.start + 1)), this.e.formatMessage(f), LEVELS[f.level]);
    d.source = SOURCE;
    d.code = { value: f.rule, target: vscode.Uri.parse(RULES_DOCS) };
    return d;
  }

  private updateStatus(): void {
    if (!this.folders.size) return this.status.hide();
    const findings = [...this.folders.values()].flatMap((e) => e.findings);
    const broken = [...this.folders.values()].some((e) => e.error);
    const { errors, warnings } = this.e.summarize(findings);
    this.status.text = broken ? "$(error) Voxium" : errors || warnings ? `$(shield) Voxium $(error) ${errors} $(warning) ${warnings}` : "$(shield) Voxium";
    this.status.tooltip = broken ? "Voxium cannot read the rules of a folder. Click to check again." : `Voxium: ${this.e.summaryText(findings)} Click to check the workspace.`;
    this.status.show();
  }

  /** The finding behind a diagnostic of ours. VS Code hands code actions copies, so they are matched by rule and line. */
  private findingFor(uri: vscode.Uri, d: vscode.Diagnostic): { entry: Folder; finding: Engine.Finding } | null {
    if (d.source !== SOURCE) return null;
    const shown = this.shown.get(uri.toString());
    const rule = typeof d.code === "object" ? String(d.code.value) : String(d.code);
    const finding = shown?.findings.find((f) => f.rule === rule && f.line === d.range.start.line);
    return shown && finding ? { entry: shown.entry, finding } : null;
  }

  // --- Quick fixes and hovers ---

  provideCodeActions(document: vscode.TextDocument, _range: vscode.Range, context: vscode.CodeActionContext): vscode.CodeAction[] {
    const at = this.locate(document.uri);
    if (!at) return [];
    const actions: vscode.CodeAction[] = [];
    let explained = false;
    for (const d of context.diagnostics) {
      const found = this.findingFor(document.uri, d);
      if (!found) continue;
      const { finding: f, entry } = found;
      if (f.onLine && f.useInstead?.length && f.line < document.lineCount) {
        const text = document.lineAt(f.line).text;
        const r = this.e.importRange(text);
        for (const target of f.useInstead.filter((t) => !/[*?{[]/.test(t)).slice(0, 3)) {
          const spec = this.e.relativeSpecifier(at.rel, target, text.slice(r.start, r.end));
          const fix = new vscode.CodeAction(`Import from ${spec} instead`, vscode.CodeActionKind.QuickFix);
          fix.edit = new vscode.WorkspaceEdit();
          fix.edit.replace(document.uri, new vscode.Range(f.line, r.start, f.line, r.end), spec);
          fix.diagnostics = [d];
          fix.isPreferred = true;
          actions.push(fix);
        }
      }
      const type = entry.project?.arch.rules.find((r) => r.id === f.rule)?.type;
      if (!explained && type && LAYER_TYPES.has(type)) {
        explained = true;
        const explain = new vscode.CodeAction("Voxium: Explain the layer order", vscode.CodeActionKind.QuickFix);
        explain.command = { command: "voxium.showLayerOrder", title: "Explain the layer order", arguments: [document.uri] };
        explain.diagnostics = [d];
        actions.push(explain);
      }
      if (type) {
        const open = new vscode.CodeAction(`Voxium: Open ${f.rule} in ${this.e.ARCH_FILE_PATH}`, vscode.CodeActionKind.QuickFix);
        open.command = { command: "voxium.openRule", title: `Open ${f.rule}`, arguments: [entry.folder.uri, f.rule] };
        open.diagnostics = [d];
        actions.push(open);
      }
    }
    return actions;
  }

  provideHover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
    const at = this.locate(document.uri);
    const arch = at?.entry.project?.arch;
    const shown = this.shown.get(document.uri.toString());
    if (!at || !arch || !shown) return undefined;
    const here = shown.findings.filter((f) => f.line === position.line && LAYER_TYPES.has(arch.rules.find((r) => r.id === f.rule)?.type ?? ""));
    if (!here.length) return undefined;
    const md = new vscode.MarkdownString(this.e.layerOrder(arch, at.rel).markdown);
    md.appendMarkdown(`\n\n[Rules in Voxium](${RULES_DOCS})`);
    return new vscode.Hover(md);
  }

  // --- Commands ---

  private async checkWorkspace(): Promise<void> {
    if (!this.folders.size) this.loadFolders();
    if (!this.folders.size) {
      void vscode.window.showWarningMessage(`Voxium: no ${this.e.ARCH_FILE_PATH} in this workspace. Run "npx voxium init" to create one.`);
      return;
    }
    for (const entry of this.folders.values()) this.reload(entry);
    clearTimeout(this.timer);
    this.check();
    const entries = [...this.folders.values()];
    const broken = entries.find((e) => e.error);
    const message = broken ? `Voxium cannot check ${broken.folder.name}: ${broken.error}` : `Voxium: ${this.e.summaryText(entries.flatMap((e) => e.findings))}`;
    const pick = await (broken ? vscode.window.showErrorMessage(message, "Show problems") : vscode.window.showInformationMessage(message, "Show problems"));
    if (pick) await vscode.commands.executeCommand("workbench.actions.view.problems");
  }

  private async showLayerOrder(uri?: vscode.Uri): Promise<void> {
    const target = uri ?? vscode.window.activeTextEditor?.document.uri;
    const at = target ? this.locate(target) : null;
    const entry = at?.entry ?? [...this.folders.values()].find((e) => e.project);
    if (!entry?.project) {
      void vscode.window.showWarningMessage(`Voxium: no readable ${this.e.ARCH_FILE_PATH} in this workspace.`);
      return;
    }
    const order = this.e.layerOrder(entry.project.arch, at?.rel);
    await vscode.window.showInformationMessage("Voxium layer order", { modal: true, detail: order.text });
  }

  private async openRule(folder: vscode.Uri, rule: string): Promise<void> {
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(folder, this.e.ARCH_FILE_PATH));
    const at = doc.getText().search(new RegExp(`"id"\\s*:\\s*"${rule.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
    const pos = doc.positionAt(Math.max(0, at));
    await vscode.window.showTextDocument(doc, { selection: new vscode.Range(pos, pos) });
  }
}

function readOr(file: string): string {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const engine: EngineModule = await import("./engine.js");
  new Voxium(engine).start(context);
}

export function deactivate(): void {}
