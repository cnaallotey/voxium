import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let root = "";
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "voxium-coupling-"));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true });
});

const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: root, stdio: "pipe" });

/** One commit a list of file changes; each change appends a line so the file differs. */
function commits(list: string[][]): void {
  git("init", "-q");
  list.forEach((files, i) => {
    for (const f of files) {
      fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
      fs.appendFileSync(path.join(root, f), `// ${i}\n`);
    }
    git("add", "-A");
    git("commit", "-q", "-m", `c${i}`);
  });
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

const ARCH = {
  version: 1,
  modules: { api: { paths: ["src/api/**"] }, billing: { paths: ["src/billing/**"] } },
  layers: ["api", "billing"],
  rules: [{ id: "LAYER01", type: "layers", description: "Import down only.", rationale: "r", severity: "block" }],
  exceptions: [],
};

describe("voxium coupling", () => {
  it("reports modules that change together without imports, as text and json", async () => {
    commits([["voxium/architecture.json"], ...Array.from({ length: 3 }, () => ["src/api/a.ts", "src/billing/b.ts"])]);
    fs.writeFileSync(path.join(root, "voxium/architecture.json"), JSON.stringify(ARCH));
    const text = await voxium("coupling");
    expect(text.code).toBe(0);
    expect(text.out).toContain("hidden coupling");
    expect(text.out).toContain("api + billing: 3 commits together (100%)");
    const json = await voxium("coupling", "--format", "json");
    expect(JSON.parse(json.out).hidden).toMatchObject([{ a: "api", b: "billing", together: 3, dependency: "none" }]);
  });

  it("lists what changes with one file, with the inferred modules when there is no architecture", async () => {
    commits(Array.from({ length: 3 }, () => ["src/api/a.ts", "src/api/a.test.ts"]));
    const { code, out, err } = await voxium("coupling", "--file", "./src/api/a.ts");
    expect(code).toBe(0);
    expect(err).toContain("using the modules Voxium infers");
    expect(out).toContain("src/api/a.ts changed in 3 of the 3 commits read.");
    expect(out).toContain("src/api/a.test.ts: 3 commits together (100%)");
  });

  it("fails outside a git repository and refuses bad options", async () => {
    expect((await voxium("coupling")).code).toBe(1);
    expect((await voxium("coupling", "--since", "--oops")).err).toContain("--since needs a value");
    expect((await voxium("coupling", "--max-commits", "0")).err).toContain("--max-commits needs a whole number");
    commits([["a.ts"]]);
    expect((await voxium("coupling", "--since", "$(touch x)")).err).toContain("--since needs a date");
    expect((await voxium("coupling", "--format", "sarif")).err).toContain("coupling prints text or json");
  });
});
