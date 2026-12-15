import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Project } from "./project.js";

const arch = {
  version: 1,
  modules: {
    ui: { paths: ["src/ui/**"] },
    services: { paths: ["src/services/**"] },
    data: { paths: ["src/data/**"] },
  },
  layers: ["ui", "services", "data"],
  rules: [
    { id: "LAYER01", type: "layers", severity: "block", description: "Layers point down.", rationale: "Lower layers stay reusable." },
    { id: "API01", type: "public_api", module: "data", entries: ["src/data/index.ts"], severity: "block", description: "Data through its index.", rationale: "Its insides can change." },
    { id: "SIZE01", type: "max_file_lines", max: 5, severity: "warn", description: "Small files.", rationale: "Small files are easy to change." },
  ],
  exceptions: [],
};

let root: string;

function write(rel: string, text: string) {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "voxium-vscode-"));
  write("voxium/architecture.json", JSON.stringify(arch, null, 2));
  write("src/ui/page.ts", `import { list } from "../services/list.js";\nexport const page = list;\n`);
  write("src/services/list.ts", `import { rows } from "../data/index.js";\nexport const list = rows;\n`);
  write("src/data/index.ts", `export { rows } from "./rows.js";\n`);
  write("src/data/rows.ts", `export const rows = [];\n`);
});

afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("Project", () => {
  it("finds nothing in a project that keeps its rules", () => {
    expect(Project.load(root).check().findings).toEqual([]);
  });

  it("reports a saved violation on the line of the import, with its rule, severity and why", () => {
    write("src/data/rows.ts", `export const rows = [];\nimport { page } from "../ui/page.js";\n`);
    const { findings } = Project.load(root).check();
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ file: "src/data/rows.ts", line: 1, onLine: true, rule: "LAYER01", level: "error", why: "Lower layers stay reusable.", fresh: false });
  });

  it("checks the unsaved text of an open editor, and marks what it adds as fresh until it is saved", () => {
    const p = Project.load(root);
    const typed = `import { list } from "../services/list.js";\nimport { page } from "../ui/page.js";\nexport const x = [list, page];\n`;
    expect(p.setOpen("src/services/list.ts", typed)).toBe(true);
    const live = p.check().findings;
    expect(live.map((f) => [f.file, f.line, f.rule, f.fresh])).toEqual([["src/services/list.ts", 1, "LAYER01", true]]);
    // The disk has not changed: closing the editor without saving clears it.
    expect(p.setOpen("src/services/list.ts", undefined)).toBe(true);
    expect(p.check().findings).toEqual([]);
    // Saved, it is no longer fresh, only a violation.
    p.setOpen("src/services/list.ts", typed);
    expect(p.setDisk("src/services/list.ts", typed)).toBe(true);
    expect(p.hasUnsaved()).toBe(false);
    expect(p.check().findings.map((f) => [f.rule, f.fresh])).toEqual([["LAYER01", false]]);
  });

  it("answers a fresh import into a module's insides as check_import does, with the entry files to import instead", () => {
    const p = Project.load(root);
    p.setOpen("src/services/list.ts", `import { rows } from "../data/rows.js";\nexport const list = rows;\n`);
    const [f] = p.check().findings;
    expect(f).toMatchObject({ rule: "API01", fresh: true, line: 0, useInstead: ["src/data/index.ts"] });
  });

  it("keeps an old violation quiet as fresh when an edit only moves it", () => {
    write("src/data/rows.ts", `import { page } from "../ui/page.js";\nexport const rows = [page];\n`);
    const p = Project.load(root);
    p.setOpen("src/data/rows.ts", `// moved down\nimport { page } from "../ui/page.js";\nexport const rows = [page];\n`);
    expect(p.check().findings.map((f) => [f.line, f.fresh])).toEqual([[1, false]]);
  });

  it("hides violations accepted in the baseline, and shows them as information when asked", () => {
    write("src/data/rows.ts", `import { page } from "../ui/page.js";\nexport const rows = [page];\n`);
    const [found] = Project.load(root).check().findings;
    write("voxium/baseline.json", JSON.stringify({ violations: [found.id] }));
    const p = Project.load(root);
    expect(p.check().findings).toEqual([]);
    expect(p.check({ showAccepted: true }).findings.map((f) => [f.rule, f.level, f.accepted])).toEqual([["LAYER01", "information", true]]);
  });

  it("shows a warning rule as a warning about the whole file", () => {
    write("src/ui/page.ts", `import { list } from "../services/list.js";\n${"export const a = 1;\n".repeat(8)}`);
    const [f] = Project.load(root).check().findings;
    expect(f).toMatchObject({ rule: "SIZE01", level: "warning", onLine: false, line: 0 });
  });

  it("reports an open file that cannot be read to its end", () => {
    const p = Project.load(root);
    p.setOpen("src/ui/page.ts", `import { list } from "../services/list.js";\nexport const page = (;\n`);
    expect(p.check().findings.map((f) => [f.file, f.rule, f.level])).toEqual([["src/ui/page.ts", "VOXIUM-UNREAD", "error"]]);
  });

  it("shows an expired exception on voxium/architecture.json, at the exception", () => {
    write("src/data/rows.ts", `import { page } from "../ui/page.js";\nexport const rows = [page];\n`);
    const exception = { rule: "LAYER01", file: "src/data/rows.ts", owner: "@lead", reason: "Until the split.", expires: "2020-01-01" };
    write("voxium/architecture.json", JSON.stringify({ ...arch, exceptions: [exception] }, null, 2));
    const expired = Project.load(root).check().findings.find((f) => f.rule === "VOXIUM-EXPIRED");
    expect(expired).toMatchObject({ file: "voxium/architecture.json", onLine: true, level: "error", why: "Until the split." });
    const lines = fs.readFileSync(path.join(root, "voxium/architecture.json"), "utf8").split("\n");
    expect(lines[expired!.line]).toContain('"expires": "2020-01-01"');
  });

  it("ignores files it does not know until a reload, and learns new ones then", () => {
    const p = Project.load(root);
    expect(p.setOpen("src/ui/new.ts", `import "../data/rows.js";`)).toBe(false);
    write("src/ui/new.ts", `import "../data/rows.js";\n`);
    expect(p.setDisk("src/ui/new.ts", `import "../data/rows.js";\n`)).toBe(false);
    p.reload();
    expect(p.knows("src/ui/new.ts")).toBe(true);
    expect(p.check().findings.map((f) => [f.file, f.rule])).toEqual([["src/ui/new.ts", "API01"]]);
  });

  it("checks Ruby, Swift and Dart as the rest, by the config files that say how their names resolve", () => {
    write("src/data/up.rb", "require_relative '../ui/page'\n");
    write("src/ui/page.rb", "");
    write("Package.swift", `let package = Package(name: "shop", targets: [.target(name: "Data", path: "src/data"), .target(name: "UI", path: "src/ui")])\n`);
    write("src/data/Store.swift", "import UI\n");
    write("src/ui/Page.swift", "public struct Page {}\n");
    write("pubspec.yaml", "name: shop\n");
    write("lib/a.dart", "");
    write("src/data/store.dart", "import '../ui/page.dart';\n");
    write("src/ui/page.dart", "");
    const p = Project.load(root);
    expect(p.check().findings.map((f) => [f.file, f.line, f.rule])).toEqual([["src/data/Store.swift", 0, "LAYER01"], ["src/data/store.dart", 0, "LAYER01"], ["src/data/up.rb", 0, "LAYER01"]]);
    expect(p.setOpen("src/data/up.rb", "# require_relative '../ui/page'\n")).toBe(true);
    expect(p.check().findings.map((f) => f.file)).toEqual(["src/data/Store.swift", "src/data/store.dart"]);
    expect(["a.rb", "x/Gemfile", "x.gemspec", "Package.swift", "a/pubspec.yaml", "a.dart"].every(Project.mayMatter)).toBe(true);
  });

  it("forgets a deleted file", () => {
    write("src/data/rows.ts", `import { page } from "../ui/page.js";\nexport const rows = [page];\n`);
    const p = Project.load(root);
    expect(p.check().findings).toHaveLength(1);
    expect(p.setDisk("src/data/rows.ts", null)).toBe(true);
    expect(p.knows("src/data/rows.ts")).toBe(false);
    expect(p.check().findings.map((f) => f.file)).not.toContain("src/data/rows.ts");
  });

  it("says why it cannot start when the rules are invalid", () => {
    write("voxium/architecture.json", "{ not json");
    expect(() => Project.load(root)).toThrow(/voxium\/architecture.json is not valid JSON/);
  });

  it("knows which files are the rules", () => {
    expect(Project.isRulesFile("voxium/architecture.json")).toBe(true);
    expect(Project.isRulesFile("voxium/baseline.json")).toBe(true);
    expect(Project.isRulesFile("src/ui/page.ts")).toBe(false);
  });
});
