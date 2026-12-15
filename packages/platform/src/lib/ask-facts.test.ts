import { describe, expect, it } from "vitest";
import { checkArchitecture, type Architecture, type Rule, type Snapshot } from "@voxium/core";
import { askedPairs, askedPaths, factInWords, importFacts, mayImport, mentions } from "./ask-facts";

const TODAY = new Date("2026-12-15T12:00:00Z");
const rule = (r: Partial<Rule> & { id: string; type: Rule["type"] }) => ({ severity: "block", description: "d", rationale: "r", ...r }) as Rule;
const arch = (modules: string[], layers: string[], rules: Rule[], more: Partial<Architecture> = {}): Architecture => ({
  version: 1,
  modules: Object.fromEntries(modules.map((m) => [m, { paths: [`src/${m}/**`] }])),
  layers,
  rules,
  exceptions: [],
  ...more,
});
type Edge = Snapshot["edges"][number];
const edges = (...e: Array<[string, string]>) => ({ edges: e.map(([from, to]): Edge => ({ from, to, imports: 2, violating: 0 })) });

describe("whether one module may import another", () => {
  const a = arch(["web", "billing", "db"], ["web", "billing", "db"], [rule({ id: "LAYER01", type: "layers" }), rule({ id: "DB01", type: "deny_dependency", from: "web", to: "db" } as never)]);

  it("is what the rules say, with the rule that says it", () => {
    const [down, up, denied, self] = importFacts(a, edges(["web", "billing"]), [["web", "billing"], ["db", "web"], ["web", "db"], ["db", "db"]], TODAY);
    expect(down).toMatchObject({ verdict: "allowed", broken: [], today: 2 });
    expect(up).toMatchObject({ verdict: "forbidden", broken: [{ rule: "LAYER01", blocks: true }] });
    expect(denied).toMatchObject({ verdict: "forbidden", broken: [{ rule: "DB01" }] });
    expect(self.verdict).toBe("allowed");
    expect(factInWords(up)).toMatch(/^No, db may not import from web: .*LAYER01/);
    expect(factInWords(down)).toMatch(/^Yes, web may import from billing\./);
  });

  it("follows a rule that only warns, and an override of an organization's rule until it runs out", () => {
    const warns = arch(["web", "db"], ["web", "db"], [rule({ id: "LAYER01", type: "layers", severity: "warn" })]);
    expect(importFacts(warns, null, [["db", "web"]], TODAY)[0].verdict).toBe("warned");
    const off = (expires: string) =>
      arch(["web", "db"], ["web", "db"], [rule({ id: "LAYER01", type: "layers", org: true } as never)], { overrides: [{ rule: "LAYER01", action: "disable", reason: "x", expires }] } as never);
    expect(importFacts(off("2027-01-01"), null, [["db", "web"]], TODAY)[0].verdict).toBe("allowed");
    expect(importFacts(off("2026-01-01"), null, [["db", "web"]], TODAY)[0].verdict).toBe("forbidden");
  });

  it("sees a cycle through other modules on the map, and says when there is no map to see it on", () => {
    const c = arch(["a", "b", "c"], [], [rule({ id: "CYCLE01", type: "no_cycles" })]);
    const map = edges(["a", "b"], ["b", "c"]);
    expect(importFacts(c, map, [["c", "a"]], TODAY)[0]).toMatchObject({ verdict: "forbidden", broken: [{ rule: "CYCLE01" }] });
    expect(importFacts(c, map, [["a", "c"]], TODAY)[0].verdict).toBe("allowed");
    const [blind] = importFacts(c, null, [["c", "a"]], TODAY);
    expect(blind).toMatchObject({ verdict: "allowed", cyclesUnknown: true });
    expect(factInWords(blind)).toContain("no map");
  });

  it("counts an import between modules that are in a cycle already as no new break, as the check does, and says so", () => {
    const c = arch(["a", "b"], [], [rule({ id: "CYCLE01", type: "no_cycles" })]);
    const [fact] = importFacts(c, edges(["a", "b"], ["b", "a"]), [["a", "b"]], TODAY);
    expect(fact).toMatchObject({ verdict: "allowed", inCycle: true });
    expect(factInWords(fact)).toContain("already depend on each other in a cycle");
  });

  it("names the entry files of a module with a public API", () => {
    const p = arch(["web", "billing"], [], [rule({ id: "API01", type: "public_api", module: "billing", entries: ["src/billing/index.ts"] } as never)]);
    expect(factInWords(importFacts(p, null, [["web", "billing"]], TODAY)[0])).toMatch(/Only through its entry files: src\/billing\/index\.ts \(API01\)/);
  });

  it("ignores modules the architecture does not have, also those named like a property of every object", () => {
    expect(importFacts(a, null, [["web", "nowhere"], ["constructor", "db"], ["__proto__", "web"]], TODAY)).toEqual([]);
  });

  it("agrees with the check itself on the real files, one way and for all modules at once", () => {
    let seed = 7;
    const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed / 2147483648);
    for (let round = 0; round < 40; round++) {
      const names = ["m0", "m1", "m2", "m3", "m4"];
      const pick = () => names[Math.floor(random() * names.length)];
      const [from, to] = [pick(), pick()];
      const rules = [
        rule({ id: "LAYER01", type: "layers", severity: random() < 0.5 ? "block" : "warn" }),
        rule({ id: "CYCLE01", type: "no_cycles", severity: random() < 0.5 ? "block" : "warn" }),
        ...(from === to ? [] : [rule({ id: "DENY01", type: "deny_dependency", from, to } as never)]),
      ].filter(() => random() < 0.7);
      const x = arch(names, names.slice(0, 3 + Math.floor(random() * 3)), rules);
      const map = edges(...Array.from({ length: 4 }, (): [string, string] => [pick(), pick()]).filter(([p, q]) => p !== q));
      const unique = { edges: map.edges.filter((e, i) => map.edges.findIndex((o) => o.from === e.from && o.to === e.to) === i) };
      const all = mayImport(x, unique, names, TODAY);
      for (const p of names) {
        for (const q of names.filter((n) => n !== p)) {
          const [fact] = importFacts(x, unique, [[p, q]], TODAY);
          // The check on files that lie in the modules' own folders, as a pull request has them.
          const e = (f: string, t: string, name: string) => ({ from: `src/${f}/${name}`, to: `src/${t}/code.ts`, specifier: t });
          const graph = (list: ReturnType<typeof e>[]) => ({ root: ".", files: [...new Set(list.flatMap((i) => [i.from, i.to]))], lines: {}, edges: list, opaque: [], unparsed: [] });
          const before = unique.edges.map((i) => e(i.from, i.to, "code.ts"));
          const baseline = checkArchitecture(x, graph(before), { today: TODAY }).violations.map((v) => v.id);
          const found = checkArchitecture(x, graph([...before, e(p, q, "new.ts")]), { baseline, today: TODAY }).violations.filter((v) => !v.baseline);
          const want = found.some((v) => v.severity === "block") ? "forbidden" : found.length ? "warned" : "allowed";
          expect([round, p, q, fact.verdict]).toEqual([round, p, q, want]);
          const listed = all.find((m) => m.module === p)!;
          expect([round, p, q, listed[want].includes(q)]).toEqual([round, p, q, true]);
        }
      }
    }
  });
});

describe("what a question is about", () => {
  const modules = ["web", "billing", "data-access", "packages/core", "use"];
  it("reads which module would import which", () => {
    expect(askedPairs("May the web layer import from billing?", modules)).toEqual({ pairs: [["web", "billing"]], sure: true });
    expect(askedPairs("Can billing be used by web?", modules)).toEqual({ pairs: [["web", "billing"]], sure: true });
    expect(askedPairs("Is web allowed to depend on data access and core?", modules).pairs).toEqual([["web", "data-access"], ["web", "packages/core"]]);
    // Neither way is said, so both are worked out.
    expect(askedPairs("billing and web?", modules)).toEqual({ pairs: [["billing", "web"], ["web", "billing"]], sure: false });
    expect(askedPairs("Where does billing code go?", modules).pairs).toEqual([]);
  });
  it("finds names however they are written, and not inside other words", () => {
    expect(mentions("Does DataAccess know Billing?", modules).map((m) => m.name)).toEqual(["data-access", "billing"]);
    expect(mentions("the webhook", modules)).toEqual([]);
  });
  it("says which module a path is in", () => {
    const a = arch(["web", "billing"], [], []);
    expect(askedPaths(a, "Where does src/billing/invoice.ts belong, and src/other?")).toEqual([{ path: "src/billing/invoice.ts", module: "billing" }, { path: "src/other", module: null }]);
  });
});
