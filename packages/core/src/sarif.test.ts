import { describe, expect, it } from "vitest";
import { checkArchitecture } from "./check.js";
import { buildGraphFromFiles } from "./graph.js";
import { EXPIRED_RULE, MAX_SARIF_RESULTS, sarifUri, toSarif, UNREAD_RULE } from "./sarif.js";
import type { Architecture, CheckResult, Violation } from "./types.js";

const ARCH: Architecture = {
  version: 1,
  modules: { ui: { paths: ["src/ui/**"] }, data: { paths: ["src/data/**"] } },
  layers: ["ui", "data"],
  rules: [
    { id: "LAYER01", type: "layers", description: "Import down only.", rationale: "Keeps data reusable.", severity: "block" },
    { id: "SIZE01", type: "max_file_lines", max: 2, description: "Small files.", rationale: "Easier to change.", severity: "warn" },
    { id: "ADV01", type: "advisory", description: "Thin controllers.", rationale: "r", severity: "warn" },
  ],
  exceptions: [],
};

const check = (files: Record<string, string>, arch = ARCH, baseline: string[] = []) => checkArchitecture(arch, buildGraphFromFiles(files), { baseline, today: new Date("2026-12-04") });
const sarif = (result: CheckResult, arch = ARCH, unparsed: Array<{ file: string; reason: string }> = []) => toSarif({ arch, result, unparsed, version: "1.2.3", archFile: "voxium/architecture.json" });

describe("toSarif", () => {
  it("lists the rules and puts each violation on its file and line", () => {
    const result = check({ "src/ui/page.ts": "", "src/data/db.ts": "import '../ui/page';\n\n\n" });
    const log = sarif(result);
    expect(log.version).toBe("2.1.0");
    const run = log.runs[0];
    expect(run.tool.driver).toMatchObject({ name: "Voxium", version: "1.2.3" });
    // Advisory rules are not checked by a check, so they are not rules of the run.
    expect(run.tool.driver.rules.map((r) => r.id)).toEqual(["LAYER01", "SIZE01"]);
    expect(run.tool.driver.rules[0]).toMatchObject({ defaultConfiguration: { level: "error" }, shortDescription: { text: "Import down only." }, help: { text: "Keeps data reusable." } });
    expect(run.tool.driver.rules[1].defaultConfiguration.level).toBe("warning");
    const layer = run.results.find((r) => r.ruleId === "LAYER01")!;
    expect(layer).toMatchObject({
      level: "error",
      ruleIndex: 0,
      locations: [{ physicalLocation: { artifactLocation: { uri: "src/data/db.ts", uriBaseId: "%SRCROOT%" }, region: { startLine: 1 } } }],
      partialFingerprints: { "voxiumViolation/v1": "LAYER01:src/data/db.ts->src/ui/page.ts" },
    });
    expect(layer.message.text).toContain("Fix:");
    // A file size violation has no line, so it has no region.
    const size = run.results.find((r) => r.ruleId === "SIZE01")!;
    expect(size.level).toBe("warning");
    expect(size.locations[0].physicalLocation.region).toBeUndefined();
    expect(run.invocations[0].executionSuccessful).toBe(true);
  });

  it("leaves out accepted debt", () => {
    const files = { "src/ui/page.ts": "", "src/data/db.ts": "import '../ui/page'" };
    const result = check(files, ARCH, ["LAYER01:src/data/db.ts->src/ui/page.ts"]);
    expect(result.violations.some((v) => v.baseline)).toBe(true);
    expect(sarif(result).runs[0].results.filter((r) => r.ruleId === "LAYER01")).toEqual([]);
    const excepted = check(files, { ...ARCH, exceptions: [{ rule: "LAYER01", file: "src/data/**", owner: "a", reason: "b", expires: "2027-01-01" }] });
    expect(sarif(excepted).runs[0].results.filter((r) => r.ruleId === "LAYER01")).toEqual([]);
  });

  it("reports expired exceptions and overrides on the architecture file, and unread files", () => {
    const arch: Architecture = { ...ARCH, exceptions: [{ rule: "LAYER01", file: "src/x.ts", owner: "ana", reason: "migration", expires: "2026-01-01" }] };
    const result = check({ "src/ui/page.ts": "" }, arch);
    result.expiredOverrides = [{ rule: "ORG01", action: "warn", owner: "bo", reason: "later", expires: "2026-02-01" }];
    const run = sarif(result, arch, [{ file: "src/ui/odd file#1.ts", reason: "ends inside a string" }]).runs[0];
    const expired = run.results.filter((r) => r.ruleId === EXPIRED_RULE);
    expect(expired).toHaveLength(2);
    expect(expired[0].locations[0].physicalLocation.artifactLocation.uri).toBe("voxium/architecture.json");
    expect(expired[0].message.text).toContain("ana");
    const unread = run.results.find((r) => r.ruleId === UNREAD_RULE)!;
    expect(unread.locations[0].physicalLocation.artifactLocation.uri).toBe("src/ui/odd%20file%231.ts");
    expect(run.tool.driver.rules[unread.ruleIndex].id).toBe(UNREAD_RULE);
    expect(run.invocations[0].executionSuccessful).toBe(false);
  });

  it("keeps control characters out of messages, and stops at the most code scanning takes", () => {
    const v = (i: number): Violation => ({ id: `X:${i}`, ruleId: "LAYER01", severity: "block", file: `src/f${i}.ts`, message: "bad\u001b[2J\nname", fix: "fix", rationale: "r" });
    const result: CheckResult = { violations: Array.from({ length: MAX_SARIF_RESULTS + 3 }, (_, i) => v(i)), cycles: new Map(), expiredExceptions: [], expiredOverrides: [], opaque: [], stats: { files: 0, assigned: 0, edges: 0, modules: 0, unresolved: 0 } };
    const run = sarif(result).runs[0];
    expect(run.results).toHaveLength(MAX_SARIF_RESULTS);
    expect(run.results[0].message.text).not.toMatch(/[\u001b]/);
    expect(run.invocations[0].toolExecutionNotifications?.[0].message.text).toContain("3 more");
  });

  it("gives a rule that the architecture does not have one of its own", () => {
    const result = check({ "src/ui/page.ts": "" });
    result.violations.push({ id: "GONE:a", ruleId: "GONE", severity: "warn", file: "a.ts", message: "m", fix: "f", rationale: "r" });
    const run = sarif(result).runs[0];
    const r = run.results.find((x) => x.ruleId === "GONE")!;
    expect(run.tool.driver.rules[r.ruleIndex].id).toBe("GONE");
  });
});

describe("sarifUri", () => {
  it("encodes each part of a path", () => {
    expect(sarifUri("./src/a b/c%d.ts")).toBe("src/a%20b/c%25d.ts");
    expect(sarifUri("src/[id]/page.tsx")).toBe("src/%5Bid%5D/page.tsx");
  });
});

describe("the workflow's code scanning step", () => {
  it("is only there when asked for, and the CLI it runs can still be read from it", async () => {
    const { buildSetupFiles, cliPackageInWorkflow, renderWorkflow, workflowHasCodeScanning } = await import("./generate.js");
    const plain = renderWorkflow("voxium@1.2.3");
    expect(plain).not.toContain("security-events");
    expect(plain).not.toContain("--sarif");
    expect(workflowHasCodeScanning(plain)).toBe(false);
    const scan = renderWorkflow("voxium@1.2.3", { codeScanning: true });
    expect(scan).toContain("  security-events: write\n");
    expect(scan).toContain('--format github --sarif "$RUNNER_TEMP/voxium.sarif"');
    expect(scan).toMatch(/- name: Upload to code scanning\n\s+if: always\(\)\n\s+continue-on-error: true\n\s+uses: github\/codeql-action\/upload-sarif@v3/);
    expect(scan).toContain("checkout_path: ${{ github.workspace }}/repo");
    expect(workflowHasCodeScanning(scan)).toBe(true);
    expect(cliPackageInWorkflow(scan)).toBe("voxium@1.2.3");
    const files = buildSetupFiles({ arch: ARCH, baseline: [], cliPackage: "voxium@1.2.3", codeScanning: true });
    expect(workflowHasCodeScanning(files[".github/workflows/voxium.yml"])).toBe(true);
    // Without a CLI to run there is no workflow at all, with or without code scanning.
    expect(buildSetupFiles({ arch: ARCH, baseline: [], codeScanning: true })[".github/workflows/voxium.yml"]).toBeUndefined();
  });
});
