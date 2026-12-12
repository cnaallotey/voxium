import { assignModules, forbiddenEdge, layersDescription, validateArchitecture, type Architecture, type Rule } from "@voxium/core";
import { describe, expect, it } from "vitest";
import { allowImport, draftEdges, forbidImport, importState, layersWords, MAX_REASON, MAX_SPLIT_PATHS, moveModule, renameModule, splitModule, type Step } from "./visual-edit";

const words = { description: "d", rationale: "r", severity: "block" as const };
const base = (): Architecture => ({
  version: 1,
  modules: { ui: { paths: ["src/ui/**"], owners: ["alice"] }, services: { paths: ["src/services/**"] }, data: { paths: ["src/data/**"] }, tools: { paths: ["tools/**"] } },
  layers: ["ui", "services", "data"],
  rules: [
    { id: "L", type: "layers", ...words, description: layersDescription(["ui", "services", "data"]) } as Rule,
    { id: "D", type: "deny_dependency", from: "ui", to: "data", ...words },
    { id: "E", type: "deny_external", module: "*", packages: ["x"], except: ["services"], ...words },
    { id: "N", type: "naming", module: "services", files: "**/*.ts", style: "kebab", ...words },
    { id: "P", type: "placement", files: "**/*.sql", modules: ["services", "data"], ...words },
    { id: "A", type: "public_api", module: "services", entries: ["src/services/index.ts"], ...words },
    { id: "S", type: "service_dependency", services: [{ name: "services", paths: ["svc/**"] }, { name: "data", paths: ["db/**"] }], allowed: [{ from: "services", to: "data" }], ...words } as unknown as Rule,
  ],
  exceptions: [],
  contracts: [{ path: "api/s.yaml", owner: "services" }, { path: "api/x.yaml" }],
});

/** The draft a step makes, which must be one the server would take. */
function made(step: Step): Architecture {
  if (!step.ok) throw new Error(step.why);
  const checked = validateArchitecture(step.arch);
  if (!checked.ok) throw new Error(checked.errors.join(" "));
  return step.arch;
}

describe("moving a module", () => {
  it("along the layers, out of them and into them, with the layers rule's words following the order", () => {
    const a = made(moveModule(base(), "data", 0));
    expect(a.layers).toEqual(["data", "ui", "services"]);
    expect(a.rules[0].description).toBe(layersDescription(["data", "ui", "services"]));
    const out = made(moveModule(a, "ui", null));
    expect(out.layers).toEqual(["data", "services"]);
    expect(made(moveModule(out, "tools", 99)).layers).toEqual(["data", "services", "tools"]);
    expect(made(moveModule(base(), "tools", -5)).layers[0]).toBe("tools");
  });

  it("keeps words someone wrote for the layers rule", () => {
    const a = base();
    a.rules[0] = { ...a.rules[0], description: "Our own words." };
    expect(made(moveModule(a, "data", 0)).rules[0].description).toBe("Our own words.");
    expect(layersWords(["a", "b"])).toBe(layersDescription(["a", "b"]));
  });

  it("says why it cannot", () => {
    expect(moveModule(base(), "nope", 0)).toMatchObject({ ok: false });
    expect(moveModule(base(), "constructor", 0)).toMatchObject({ ok: false });
    expect(moveModule(base(), "tools", null)).toMatchObject({ ok: false, why: expect.stringMatching(/not in the layers/) });
    expect(moveModule(base(), "ui", 0)).toMatchObject({ ok: false, why: expect.stringMatching(/already there/) });
  });
});

describe("renaming a module", () => {
  it("renames it in the layers, in every rule about modules and in the contracts it owns, and in nothing else", () => {
    const a = made(renameModule(base(), "services", " logic "));
    expect(Object.keys(a.modules)).toEqual(["ui", "logic", "data", "tools"]);
    expect(a.layers).toEqual(["ui", "logic", "data"]);
    expect(a.rules[0].description).toBe(layersDescription(["ui", "logic", "data"]));
    const by = Object.fromEntries(a.rules.map((r) => [r.id, r as unknown as Record<string, unknown>]));
    expect(by.E.except).toEqual(["logic"]);
    expect(by.E.module).toBe("*");
    expect(by.N.module).toBe("logic");
    expect(by.P.modules).toEqual(["logic", "data"]);
    expect(by.A.module).toBe("logic");
    // A service is not a module, even with the same name.
    expect(by.S.allowed).toEqual([{ from: "services", to: "data" }]);
    expect(a.contracts).toEqual([{ path: "api/s.yaml", owner: "logic" }, { path: "api/x.yaml" }]);
    expect(made(renameModule(base(), "ui", "web")).rules.find((r) => r.id === "D")).toMatchObject({ from: "web", to: "data" });
  });

  it("refuses names a module may not have, or that are taken", () => {
    for (const bad of ["", " ", "a b", "*", "-x", "_x", "x".repeat(65), "a/b", "ui", "data"]) expect(renameModule(base(), "services", bad).ok, bad).toBe(false);
    expect(renameModule(base(), "services", "services")).toMatchObject({ ok: false });
    expect(renameModule(base(), "toString", "x")).toMatchObject({ ok: false, why: expect.stringMatching(/no module/) });
    // A name every object has is still a name a module may take.
    expect(made(renameModule(base(), "tools", "constructor")).modules).toHaveProperty("constructor");
  });
});

describe("splitting a module", () => {
  it("makes a module that takes the files of its paths, just above the one it came from, with the same owners", () => {
    const a = made(splitModule(base(), "ui", "widgets", ["src/ui/widgets/**", " ", "src/ui/widgets/**"]));
    expect(Object.keys(a.modules)).toEqual(["widgets", "ui", "services", "data", "tools"]);
    expect(a.modules.widgets).toEqual({ paths: ["src/ui/widgets/**"], owners: ["alice"] });
    expect(a.layers).toEqual(["widgets", "ui", "services", "data"]);
    const files = assignModules(a, ["src/ui/widgets/Button.ts", "src/ui/Page.ts"]);
    expect([...files.entries()]).toEqual([["src/ui/widgets/Button.ts", "widgets"], ["src/ui/Page.ts", "ui"]]);
    // A module named as what every object has is kept, also __proto__, which JSON.parse makes a module like any other.
    const odd = JSON.parse('{"version":1,"modules":{"__proto__":{"paths":["p/**"]},"constructor":{"paths":["c/**"]}},"layers":["__proto__","constructor"],"rules":[],"exceptions":[]}') as Architecture;
    const split = made(splitModule(odd, "__proto__", "inner", ["p/inner/**"]));
    expect(Object.keys(split.modules)).toEqual(["inner", "__proto__", "constructor"]);
    expect(JSON.parse(JSON.stringify(split)).layers).toEqual(["inner", "__proto__", "constructor"]);
    expect(Object.keys(made(renameModule(odd, "__proto__", "proto")).modules)).toEqual(["proto", "constructor"]);
    // A module outside the layers splits into one outside them too.
    expect(made(splitModule(base(), "tools", "scripts", ["tools/scripts/**"])).layers).toEqual(base().layers);
  });

  it("refuses paths outside the repository, too many, or none", () => {
    expect(splitModule(base(), "ui", "w", [])).toMatchObject({ ok: false });
    expect(splitModule(base(), "ui", "w", ["", "  "])).toMatchObject({ ok: false });
    for (const bad of ["/etc/**", "../x/**", "src/../../x", "C:/x", "src\\x", "x".repeat(513)]) expect(splitModule(base(), "ui", "w", [bad]).ok, bad).toBe(false);
    expect(splitModule(base(), "ui", "w", Array.from({ length: MAX_SPLIT_PATHS + 1 }, (_, i) => `src/ui/p${i}/**`))).toMatchObject({ ok: false });
    expect(splitModule(base(), "ui", "data", ["src/ui/x/**"])).toMatchObject({ ok: false, why: expect.stringMatching(/already/) });
    expect(splitModule(base(), "nope", "w", ["x/**"])).toMatchObject({ ok: false });
  });
});

describe("imports between two modules", () => {
  it("are forbidden exactly where the check forbids them", () => {
    const drafts = [base(), made(moveModule(base(), "data", 0)), made(moveModule(base(), "services", null)), { ...base(), rules: base().rules.filter((r) => r.type !== "layers") }];
    const names = Object.keys(base().modules);
    for (const a of drafts) {
      for (const from of names) for (const to of names) expect(importState(a, from, to).state === "layers" || importState(a, from, to).state === "rule", `${from}>${to}`).toBe(forbiddenEdge(a, from, to));
    }
  });

  it("can be forbidden with a rule that says why, numbered after the rules there are", () => {
    const a = made(forbidImport(base(), "services", "ui", "  Services are below the screens. ", "warn"));
    expect(a.rules.at(-1)).toEqual({ id: "NODEP01", type: "deny_dependency", from: "services", to: "ui", description: "Code in services must not import ui.", rationale: "Services are below the screens.", severity: "warn" });
    expect(made(forbidImport(a, "tools", "ui", "x")).rules.at(-1)!.id).toBe("NODEP02");
    expect(forbidImport(a, "services", "ui", "again")).toMatchObject({ ok: false, why: expect.stringMatching(/NODEP01 already/) });
    expect(forbidImport(base(), "ui", "ui", "x")).toMatchObject({ ok: false });
    expect(forbidImport(base(), "ui", "nope", "x")).toMatchObject({ ok: false });
    expect(forbidImport(base(), "tools", "ui", " ")).toMatchObject({ ok: false, why: expect.stringMatching(/Say why/) });
    expect(forbidImport(base(), "tools", "ui", "x".repeat(MAX_REASON + 1))).toMatchObject({ ok: false });
  });

  it("can be allowed by removing the rule that forbids them, but not one from the organization or the layer order", () => {
    const a = made(allowImport(base(), "ui", "data"));
    expect(a.rules.map((r) => r.id)).not.toContain("D");
    expect(importState(a, "ui", "data")).toEqual({ state: "allowed" });
    expect(allowImport(a, "ui", "data")).toMatchObject({ ok: false, why: expect.stringMatching(/allowed already/) });
    expect(allowImport(base(), "data", "ui")).toMatchObject({ ok: false, why: expect.stringMatching(/layer order forbids/) });
    const org = base();
    org.rules[1] = { ...org.rules[1], org: { org: "acme", version: 1 } } as Rule;
    expect(allowImport(org, "ui", "data")).toMatchObject({ ok: false, why: expect.stringMatching(/organization/) });
    // Forbidden twice over: removing the rule says the layer order still forbids them.
    const both = made(forbidImport(base(), "data", "ui", "x"));
    expect(allowImport(both, "data", "ui")).toMatchObject({ ok: true, said: expect.stringMatching(/still forbids/) });
  });
});

describe("what an attack on the editor found", () => {
  it("gives a new rule no id an exception or override still names, and removes a rule's exceptions with it", () => {
    const a = made(forbidImport(base(), "tools", "ui", "x"));
    a.exceptions.push({ rule: "NODEP01", file: "tools/**", owner: "o", reason: "r", expires: "2099-01-01" });
    const allowed = made(allowImport(a, "tools", "ui"));
    expect(allowed.exceptions).toEqual([]);
    expect(allowImport(a, "tools", "ui")).toMatchObject({ said: expect.stringMatching(/with its exception/) });
    const stale = { ...base(), exceptions: [{ rule: "NODEP01", file: "src/ui/**", owner: "o", reason: "r", expires: "2099-01-01" }], overrides: [] };
    stale.overrides = [{ rule: "NODEP02", action: "warn", owner: "o", reason: "r", expires: "2099-01-01" }] as never;
    expect((forbidImport(stale, "tools", "ui", "x") as { arch: Architecture }).arch.rules.at(-1)!.id).toBe("NODEP03");
  });

  it("gives no module a name of digits alone, and splits none, as such a name comes first in the rules", () => {
    expect(renameModule(base(), "ui", "2")).toMatchObject({ ok: false, why: expect.stringMatching(/digits alone/) });
    expect(splitModule(base(), "ui", "7", ["src/ui/x/**"])).toMatchObject({ ok: false });
    expect(made(renameModule(base(), "ui", "v2")).modules).toHaveProperty("v2");
    const digits = JSON.parse('{"version":1,"modules":{"web":{"paths":["web/**"]},"2":{"paths":["src/**"]}},"layers":[],"rules":[],"exceptions":[]}') as Architecture;
    expect(splitModule(digits, "2", "part", ["src/part/**"])).toMatchObject({ ok: false, why: expect.stringMatching(/Rename it first/) });
  });

  it("refuses split paths that could take in every file, or have too many wildcards", () => {
    for (const bad of ["**", "*/x/**", "?rc/**", `src/${"*/".repeat(17)}x`]) expect(splitModule(base(), "ui", "w", [bad]).ok, bad).toBe(false);
    expect(splitModule(base(), "ui", "w", ["src/ui/**/*.tsx"]).ok).toBe(true);
  });

  it("says a split takes files from the module and those listed after it", () => {
    expect(splitModule(base(), "services", "jobs", ["src/services/jobs/**"])).toMatchObject({ said: expect.stringMatching(/that services or a module listed after it held/) });
  });

  it("renames in the words of a rule the editor made, and in no rule from the organization", () => {
    const a = made(forbidImport(base(), "tools", "data", "x"));
    expect(made(renameModule(a, "data", "store")).rules.at(-1)).toMatchObject({ to: "store", description: "Code in tools must not import store." });
    // Words someone wrote stay.
    expect(made(renameModule(base(), "data", "store")).rules.find((r) => r.id === "D")!.description).toBe("d");
    const org = base();
    org.rules[2] = { ...org.rules[2], org: { org: "acme", version: 1 } } as Rule;
    expect(renameModule(org, "services", "logic")).toMatchObject({ ok: false, why: expect.stringMatching(/Rule E comes from your organization/) });
    expect(renameModule(org, "tools", "scripts").ok).toBe(true);
  });
});

describe("the imports drawn on the map", () => {
  const edges = [
    { from: "ui", to: "services", imports: 3 },
    { from: "services", to: "data", imports: 2 },
    { from: "gone", to: "data", imports: 1 },
    { from: "__proto__", to: "data", imports: 1 },
  ];
  const names = { ui: "ui", services: "services", data: "data", tools: "tools" };

  it("follow renames, and leave out modules the rules no longer have or never had", () => {
    const a = made(renameModule(base(), "services", "logic"));
    expect(draftEdges(edges, { ...names, services: "logic" }, a)).toEqual([
      { from: "ui", to: "logic", imports: 3 },
      { from: "logic", to: "data", imports: 2 },
    ]);
    // A module split off and named as a stale one was has none.
    const split = made(splitModule(base(), "ui", "gone", ["src/ui/x/**"]));
    expect(draftEdges(edges, names, split).map((e) => e.from)).toEqual(["ui", "services"]);
  });
});
