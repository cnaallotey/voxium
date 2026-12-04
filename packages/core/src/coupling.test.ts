import { describe, expect, it } from "vitest";
import { changeCoupling, changesWith, couplingNotes, MAX_FILES_PER_COMMIT } from "./coupling.js";
import type { Architecture, ProjectGraph } from "./types.js";

const arch = {
  version: 1,
  modules: { api: { paths: ["api/**"] }, billing: { paths: ["billing/**"] }, db: { paths: ["db/**"] } },
  layers: ["api", "billing", "db"],
  rules: [],
  exceptions: [],
} as unknown as Architecture;

const graph = (edges: Array<[string, string]>): ProjectGraph =>
  ({ files: [...new Set(edges.flat())], edges: edges.map(([from, to]) => ({ from, to, specifier: to, line: 1, kind: "import" })) }) as unknown as ProjectGraph;

describe("changeCoupling", () => {
  it("finds module pairs that change together, and calls the ones with no import hidden", () => {
    const commits = [
      ["api/a.ts", "billing/b.ts"],
      ["api/a.ts", "billing/b.ts"],
      ["api/a.ts", "billing/b.ts", "package-lock.json"],
      ["api/a.ts", "db/d.ts"],
      ["api/a.ts", "db/d.ts"],
      ["api/a.ts", "db/d.ts"],
      ["db/d.ts"],
    ];
    const r = changeCoupling(commits, arch, graph([["api/a.ts", "db/d.ts"]]));
    expect(r.commits).toBe(7);
    expect(r.modules).toEqual([
      { a: "api", b: "billing", together: 3, confidence: 1, dependency: "none" },
      { a: "api", b: "db", together: 3, confidence: 0.75, dependency: "a->b" },
    ]);
    expect(r.hidden.map((m) => `${m.a}+${m.b}`)).toEqual(["api+billing"]);
    expect(r.files[0]).toEqual({ a: "api/a.ts", b: "billing/b.ts", together: 3, confidence: 1 });
    expect(r.files.some((f) => f.a.includes("lock") || f.b.includes("lock"))).toBe(false);
    expect(couplingNotes(r)[0]).toMatch(/^api and billing changed together in 3 commits \(100%/);
  });

  it("leaves out commits that change too many files, docs and ignored files, and pairs seen fewer than 3 times", () => {
    const big = Array.from({ length: MAX_FILES_PER_COMMIT + 1 }, (_, i) => `api/f${i}.ts`);
    const commits = [big, big, big, ["api/a.ts", "README.md", "gen/x.ts"], ["api/a.ts", "README.md", "gen/x.ts"], ["api/a.ts", "README.md", "gen/x.ts"], ["api/a.ts", "db/d.ts"]];
    const r = changeCoupling(commits, arch, null, { ignore: ["gen/**"] });
    expect(r.skipped).toBe(3);
    expect(r.files).toEqual([]);
    expect(r.modules).toEqual([]);
    expect(r.hidden).toEqual([]);
  });

  it("without a graph, calls nothing hidden", () => {
    const c = Array.from({ length: 4 }, () => ["api/a.ts", "billing/b.ts"]);
    const r = changeCoupling(c, arch, null);
    expect(r.modules[0].dependency).toBe("none");
    expect(r.hidden).toEqual([]);
  });

  it("does not count a file twice in one commit", () => {
    const c = Array.from({ length: 3 }, () => ["api/a.ts", "api/a.ts", "billing/b.ts"]);
    expect(changeCoupling(c, arch, null).files).toEqual([{ a: "api/a.ts", b: "billing/b.ts", together: 3, confidence: 1 }]);
  });
});

describe("changesWith", () => {
  it("lists what changes with one file and whether imports connect them", () => {
    const commits = [
      ["api/a.ts", "billing/b.ts", "db/d.ts"],
      ["api/a.ts", "billing/b.ts", "db/d.ts"],
      ["api/a.ts", "billing/b.ts", "db/d.ts", "api/c.ts"],
      ["api/c.ts"],
      ["billing/b.ts"],
    ];
    const r = changesWith(commits, "api/a.ts", graph([["api/a.ts", "db/d.ts"], ["billing/b.ts", "api/a.ts"]]));
    expect(r.commits).toBe(3);
    expect(r.changesWith).toEqual([
      { file: "billing/b.ts", together: 3, confidence: 1, imports: "imported by" },
      { file: "db/d.ts", together: 3, confidence: 1, imports: "imports" },
    ]);
  });

  it("is empty for a file the history never changed", () => {
    expect(changesWith([["a.ts", "b.ts"]], "nope.ts", null)).toEqual({ file: "nope.ts", commits: 0, changesWith: [] });
  });
});
