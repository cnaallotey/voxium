import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ARCH = {
  version: 1,
  modules: { ui: { paths: ["src/ui/**"] }, data: { paths: ["src/data/**"] } },
  layers: ["ui", "data"],
  rules: [{ id: "LAYER01", type: "layers", description: "Import down only.", rationale: "r", severity: "block" }],
  exceptions: [],
};

let root = "";
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "voxium-sarif-"));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true });
});

function write(files: Record<string, string>): void {
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), content);
  }
}

async function voxium(...args: string[]): Promise<{ code: unknown; out: string; err: string }> {
  const before = { argv: process.argv, exitCode: process.exitCode };
  const lines = { out: [] as string[], err: [] as string[] };
  const log = vi.spyOn(console, "log").mockImplementation((line: string) => void lines.out.push(line));
  const error = vi.spyOn(console, "error").mockImplementation((line: string) => void lines.err.push(line));
  try {
    process.argv = ["node", "voxium", ...args, "--root", root];
    process.exitCode = undefined;
    vi.resetModules();
    await import("./cli.js");
    await vi.waitFor(() => expect(process.exitCode).toBeDefined());
    return { code: process.exitCode, out: lines.out.join("\n"), err: lines.err.join("\n") };
  } finally {
    Object.assign(process, before);
    log.mockRestore();
    error.mockRestore();
  }
}

describe("check --format sarif", () => {
  it("prints SARIF with the same exit code as the other formats", async () => {
    write({ "voxium/architecture.json": JSON.stringify(ARCH), "src/ui/page.ts": "", "src/data/db.ts": "import '../ui/page'" });
    const { code, out } = await voxium("check", "--format", "sarif");
    expect(code).toBe(1);
    const log = JSON.parse(out);
    expect(log.version).toBe("2.1.0");
    expect(log.runs[0].results).toMatchObject([{ ruleId: "LAYER01", level: "error", locations: [{ physicalLocation: { artifactLocation: { uri: "src/data/db.ts" } } }] }]);
    write({ "src/data/db.ts": "" });
    const clean = await voxium("check", "--format", "sarif");
    expect(clean.code).toBe(0);
    expect(JSON.parse(clean.out).runs[0].results).toEqual([]);
  });

  it("writes a SARIF file next to another format", async () => {
    write({ "voxium/architecture.json": JSON.stringify(ARCH), "src/ui/page.ts": "", "src/data/db.ts": "import '../ui/page'" });
    const file = path.join(root, "out", "voxium.sarif");
    const { code, out, err } = await voxium("check", "--format", "github", "--sarif", file);
    expect(code).toBe(1);
    expect(out).toContain("::error file=src/data/db.ts");
    expect(err).toContain("SARIF written");
    expect(JSON.parse(fs.readFileSync(file, "utf8")).runs[0].results[0].ruleId).toBe("LAYER01");
  });

  it("writes the file when the check passes, with the rules of the run", async () => {
    write({ "voxium/architecture.json": JSON.stringify(ARCH), "src/ui/page.ts": "", "src/data/db.ts": "" });
    const file = path.join(root, "clean.sarif");
    const { code } = await voxium("check", "--sarif", file);
    expect(code).toBe(0);
    expect(JSON.parse(fs.readFileSync(file, "utf8")).runs[0].tool.driver.rules[0].id).toBe("LAYER01");
  });

  it("refuses --sarif without a file and an unknown format", async () => {
    write({ "voxium/architecture.json": JSON.stringify(ARCH) });
    expect((await voxium("check", "--sarif")).err).toContain("--sarif needs a file");
    expect((await voxium("check", "--format", "xml")).err).toContain('Unknown format "xml"');
  });
});

describe("init and generate --code-scanning", () => {
  it("adds the upload step, and generate keeps it once it is there", async () => {
    write({ "src/ui/page.ts": "", "src/data/db.ts": "" });
    const workflow = () => fs.readFileSync(path.join(root, ".github/workflows/voxium.yml"), "utf8");
    expect((await voxium("init", "--cli-package", "voxium@1.2.3", "--code-scanning")).code).toBe(0);
    expect(workflow()).toContain("github/codeql-action/upload-sarif@v3");
    expect((await voxium("generate")).code).toBe(0);
    expect(workflow()).toContain("github/codeql-action/upload-sarif@v3");
    expect(workflow()).toContain("voxium@1.2.3 check");
  });

  it("leaves it out unless asked", async () => {
    write({ "src/ui/page.ts": "", "src/data/db.ts": "" });
    expect((await voxium("init", "--cli-package", "voxium@1.2.3")).code).toBe(0);
    expect(fs.readFileSync(path.join(root, ".github/workflows/voxium.yml"), "utf8")).not.toContain("upload-sarif");
  });
});
