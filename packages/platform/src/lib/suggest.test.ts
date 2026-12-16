import { buildGraphFromFiles, checkArchitecture, type Architecture } from "@voxium/core";
import { describe, expect, it } from "vitest";
import { relativeSpecifier, suggestFix, suggestionBlock } from "./suggest";

const rule = { severity: "block" as const, description: "d", rationale: "r" };
const arch: Architecture = {
  version: 1,
  modules: { ui: { paths: ["src/ui/**"] }, data: { paths: ["src/data/**"] } },
  layers: ["ui", "data"],
  rules: [{ id: "API01", type: "public_api", module: "data", entries: ["src/data/index.ts"], ...rule }],
  exceptions: [],
};
const base = { "src/data/index.ts": `export * from "./db";`, "src/data/db.ts": "export const db = 1;" };

/** The suggestion for the one violation of a file of the ui module, given its contents. */
function fix(page: string, over: Partial<Architecture> = {}, extra: Record<string, string> = {}) {
  const a = { ...arch, ...over };
  const files = { ...base, ...extra, "src/ui/page.ts": page };
  const graph = buildGraphFromFiles(files);
  const v = checkArchitecture(a, graph).violations.find((x) => x.ruleId === "API01");
  return v ? suggestFix(v, a, graph, files) : "no violation";
}

describe("a suggested fix", () => {
  it("points a relative import of an internal file at the module's entry, keeping the rest of the line", () => {
    expect(fix(`import { db } from "../data/db"; // fast`)).toEqual({ line: 1, text: `import { db } from "../data/index"; // fast`, entry: "src/data/index.ts" });
    expect(fix(`\nconst { db } = require('../data/db');`)).toEqual({ line: 2, text: `const { db } = require('../data/index');`, entry: "src/data/index.ts" });
  });

  it("is not offered where the fix would be a guess", () => {
    // A name with an ending, which the entry's ending might not match.
    expect(fix(`import "../data/db.ts";`)).toBeNull();
    // The name twice on the line, so it is not certain which to change.
    expect(fix(`import "../data/db"; import("../data/db");`)).toBeNull();
    // No entry that is a file: a glob says where, not which.
    expect(fix(`import "../data/db";`, { rules: [{ ...arch.rules[0], entries: ["src/data/public/**"] }] as Architecture["rules"] })).toBeNull();
    // An entry the tree does not have.
    expect(fix(`import "../data/db";`, { rules: [{ ...arch.rules[0], entries: ["src/data/api.ts"] }] as Architecture["rules"] })).toBeNull();
    // A name that is not relative, such as an alias, which the fix cannot rewrite safely.
    expect(fix(`import "@/data/db";`, { aliases: { "@/*": ["src/*"] } })).toBeNull();
  });

  it("leaves Ruby and Dart alone, where a quoted path may be loaded or be a part of the file", () => {
    for (const [ext, line] of [["rb", "require_relative '../data/orders'"], ["dart", "part '../data/orders.dart';"]]) {
      const files = { [`src/ui/page.${ext}`]: `${line}\n`, [`src/data/orders.${ext}`]: "", [`src/data/index.${ext}`]: "" };
      const a: Architecture = {
        version: 1, modules: { ui: { paths: ["src/ui/**"] }, data: { paths: ["src/data/**"] } }, layers: ["ui", "data"], exceptions: [],
        rules: [{ id: "A1", type: "public_api", module: "data", entries: [`src/data/index.${ext}`], severity: "block", description: "d", rationale: "r" }],
      } as never;
      const graph = buildGraphFromFiles(files);
      const v = checkArchitecture(a, graph).violations[0];
      expect(v?.ruleId).toBe("A1");
      expect(suggestFix(v, a, graph, files)).toBeNull();
    }
  });

  it("is a fenced block that the code on the line cannot end", () => {
    expect(suggestionBlock("const a = 1;")).toBe("```suggestion\nconst a = 1;\n```");
    expect(suggestionBlock("const s = `````x`````;")).toBe("``````suggestion\nconst s = `````x`````;\n``````");
  });

  it("writes relative names as imports do", () => {
    expect(relativeSpecifier("src/ui/page.ts", "src/data/index.ts")).toBe("../data/index");
    expect(relativeSpecifier("src/ui/page.ts", "src/ui/x/index.tsx")).toBe("./x/index");
    expect(relativeSpecifier("page.ts", "lib/a.js")).toBe("./lib/a");
    expect(relativeSpecifier("a/b/c/page.ts", "a/x.vue")).toBe("../../x");
  });
});
