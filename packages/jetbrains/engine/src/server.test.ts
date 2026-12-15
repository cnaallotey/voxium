import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Server, type CheckRequest, type Reply, type RootRequest, type Shown } from "./server.js";

const arch = {
  version: 1,
  modules: { ui: { paths: ["src/ui/**"] }, services: { paths: ["src/services/**"] }, data: { paths: ["src/data/**"] } },
  layers: ["ui", "services", "data"],
  rules: [
    { id: "LAYER01", type: "layers", severity: "block", description: "Layers point down.", rationale: "Lower layers stay reusable." },
    { id: "API01", type: "public_api", module: "data", entries: ["src/data/index.ts"], severity: "block", description: "Data through its index.", rationale: "Its insides can change." },
    { id: "SIZE01", type: "max_file_lines", max: 5, severity: "warn", description: "Small files.", rationale: "Small files are easy to change." },
  ],
  exceptions: [],
};

let root: string;
let replies: Reply[];
let server: Server;
let id: number;

function write(rel: string, text: string) {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
}

const request = (r: Partial<RootRequest> = {}, over: Partial<CheckRequest> = {}): CheckRequest => ({ type: "check", id: ++id, roots: [{ root, ...r }], ...over });

/** Send one check and give its report. */
function check(r: Partial<RootRequest> = {}, over: Partial<CheckRequest> = {}) {
  server.receive(request(r, over));
  server.flush();
  const last = replies.at(-1)!;
  if (last.type !== "report") throw new Error(`Got ${JSON.stringify(last)}`);
  return last;
}
const found = (r?: Partial<RootRequest>, over?: Partial<CheckRequest>): Shown[] => check(r, over).roots[0].findings;

const UPWARD = `export const rows = [];\nimport { page } from "../ui/page.js";\n`;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "voxium-jetbrains-"));
  write("voxium/architecture.json", JSON.stringify(arch, null, 2));
  write("src/ui/page.ts", `import { list } from "../services/list.js";\nexport const page = list;\n`);
  write("src/services/list.ts", `import { rows } from "../data/index.js";\nexport const list = rows;\n`);
  write("src/data/index.ts", `export { rows } from "./rows.js";\n`);
  write("src/data/rows.ts", `export const rows = [];\n`);
  replies = [];
  id = 0;
  server = new Server((r) => replies.push(r));
});

afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("Server", () => {
  it("reports a violation at the module name of its import, with the rule, the reason, the fix and the layer order", () => {
    write("src/data/rows.ts", UPWARD);
    const report = check();
    expect(report).toMatchObject({ id: 1, errors: 1, warnings: 0, summary: "1 blocking in 1 file." });
    const [f] = report.roots[0].findings;
    expect(f).toMatchObject({ file: "src/data/rows.ts", line: 1, rule: "LAYER01", level: "error", inRules: true, replace: [] });
    expect(UPWARD.split("\n")[f.line].slice(f.start, f.end)).toBe("../ui/page.js");
    expect(f.text).toMatch(/\nWhy: Lower layers stay reusable\.\nFix: /);
    expect(f.layers).toContain("Layers, top to bottom: ui > services > data.");
  });

  it("checks unsaved text, and forgets it when the next request no longer has it", () => {
    const open = { "src/services/list.ts": `import { page } from "../ui/page.js";\nexport const list = page;\n` };
    expect(found({ open }).map((f) => [f.rule, f.text.startsWith("New import breaks a rule: ")])).toEqual([["LAYER01", true]]);
    expect(found()).toEqual([]);
  });

  it("offers the entry file for an import typed past a module's public_api", () => {
    const open = { "src/services/list.ts": `import { rows } from "../data/rows.js";\nexport const list = rows;\n` };
    expect(found({ open })[0]).toMatchObject({ rule: "API01", replace: ["../data/index.js"] });
  });

  it("finds the line of a file with Windows line endings without the ending in the range", () => {
    write("src/data/rows.ts", "export const rows = [1,\r\n2,\r\n3,\r\n4,\r\n5,\r\n6];\r\n");
    expect(found()[0]).toMatchObject({ rule: "SIZE01", line: 0, start: 0, end: "export const rows = [1,".length });
  });

  it("reads changed, new and deleted files of the disk only when told", () => {
    expect(found()).toEqual([]);
    write("src/data/rows.ts", UPWARD);
    expect(found()).toEqual([]);
    expect(found({ changed: ["src/data/rows.ts"] })).toHaveLength(1);
    write("src/data/more.ts", `import "../ui/page.js";\n`);
    expect(found({ changed: ["src/data/more.ts"] }).map((f) => f.file)).toEqual(["src/data/more.ts", "src/data/rows.ts"]);
    fs.rmSync(path.join(root, "src/data/more.ts"));
    expect(found({ changed: ["src/data/more.ts"] }).map((f) => f.file)).toEqual(["src/data/rows.ts"]);
  });

  it("reads a folder that appeared, and nothing of node_modules", () => {
    check();
    write("src/data/sub/a.ts", `import "../../ui/page.js";\n`);
    expect(found({ changed: ["node_modules/x/index.js"] })).toEqual([]);
    expect(found({ changed: ["src/data/sub"] }).map((f) => f.file)).toEqual(["src/data/sub/a.ts"]);
  });

  it("answers only the newest of several checks, without losing what the others said had changed", () => {
    check();
    replies.length = 0;
    write("src/data/rows.ts", UPWARD);
    server.receive(request({ changed: ["src/data/rows.ts"] }));
    server.receive(request());
    server.flush();
    server.flush();
    expect(replies.map((r) => [r.type, "id" in r && r.id])).toEqual([["superseded", 2], ["report", 3]]);
    expect(replies[1]).toMatchObject({ errors: 1 });
  });

  it("says why on voxium/architecture.json when the rules cannot be read, and recovers once they can", () => {
    write("voxium/architecture.json", "{ not json");
    const broken = check().roots[0];
    expect(broken.error).toMatch(/not valid JSON/);
    expect(broken.findings).toMatchObject([{ file: "voxium/architecture.json", line: 0, rule: "", level: "error" }]);
    expect(broken.findings[0].text).toMatch(/^Voxium cannot check this folder\. /);
    write("voxium/architecture.json", JSON.stringify(arch));
    expect(check({ changed: ["voxium/architecture.json"] }).roots[0]).toMatchObject({ error: null, findings: [] });
  });

  it("hides accepted debt unless asked", () => {
    write("src/data/rows.ts", UPWARD);
    const project = JSON.stringify({ violations: ["LAYER01:src/data/rows.ts->src/ui/page.ts"] });
    write("voxium/baseline.json", project);
    const ids = found({}, { showAccepted: true });
    expect(ids).toHaveLength(1);
    if (ids[0].level === "information") expect(found()).toEqual([]);
    expect(ids[0].level).toBe("information");
  });

  it("explains the layer order of a file, and says so when it cannot", () => {
    server.receive({ type: "layers", id: 9, root, file: "src/data/rows.ts" });
    expect(replies.at(-1)).toMatchObject({ type: "failed", id: 9 });
    check();
    server.receive({ type: "layers", id: 10, root, file: "src/data/rows.ts" });
    expect(replies.at(-1)).toMatchObject({ type: "layers", id: 10 });
    expect((replies.at(-1) as { text: string }).text).toContain("This file is in data. It may import data. It must not import ui (LAYER01), services (LAYER01).");
  });
});

describe("the bundled process", () => {
  it("greets, answers a check whose text has U+2028 in it, and ends when its stdin closes", async () => {
    const bundle = path.join(root, "engine.mjs");
    const run = (args: string[]) => spawn(process.execPath, args, { stdio: ["pipe", "pipe", "inherit"] });
    expect(await new Promise((r) => run([path.resolve(import.meta.dirname, "../bundle.mjs"), bundle]).on("close", r))).toBe(0);
    const child = run([bundle]);
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    const closed = new Promise((r) => child.on("close", r));
    child.stdin.write("not json\n");
    child.stdin.write(`${JSON.stringify(request({ open: { "src/data/rows.ts": `//  \n${UPWARD}` } }))}\n`);
    await expect.poll(() => out.split("\n").length, { timeout: 60_000 }).toBeGreaterThan(2);
    child.stdin.end();
    expect(await closed).toBe(0);
    const lines = out.trim().split("\n").map((l) => JSON.parse(l) as Reply);
    expect(lines).toMatchObject([{ type: "hello", protocol: 1 }, { type: "report", id: 1, errors: 1 }]);
  }, 120_000);
});
