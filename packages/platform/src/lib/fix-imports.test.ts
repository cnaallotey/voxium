import type { Architecture } from "@voxium/core";
import { describe, expect, it } from "vitest";
import { fixPrBody, MAX_FIXES, planImportFixes } from "./fix-imports";

const arch: Architecture = {
  version: 1,
  modules: { ui: { paths: ["src/ui/**"] }, data: { paths: ["src/data/**"] } },
  layers: ["ui", "data"],
  rules: [{ id: "API01", type: "public_api", module: "data", entries: ["src/data/index.ts"], severity: "block", description: "d", rationale: "r" }],
  exceptions: [{ rule: "API01", file: "src/ui/legacy.ts", owner: "dana", reason: "later", expires: "2999-01-01" }],
};
const files = {
  "src/data/index.ts": `export * from "./repo";\n`,
  "src/data/repo.ts": `export const repo = 1;\n`,
  "src/ui/page.ts": `import { repo } from "../data/repo";\r\nimport { x } from "./x";\r\nexport const p = repo;\r\n`,
  "src/ui/x.ts": `export const x = 1;\n`,
  "src/ui/deep/card.ts": `import { repo } from '../../data/repo';\n`,
  "src/ui/legacy.ts": `import { repo } from "../data/repo";\n`,
};
const plan = (f: Record<string, string> = files) => planImportFixes(f, Object.keys(f), arch);

describe("fixing imports that skip a module's entry", () => {
  it("rewrites only the quoted name, in each file, and keeps the line ends", () => {
    const p = plan();
    expect(p.fixed.map((f) => `${f.file}:${f.line}`).sort()).toEqual(["src/ui/deep/card.ts:1", "src/ui/page.ts:1"]);
    expect(p.files["src/ui/page.ts"]).toBe(`import { repo } from "../data/index";\r\nimport { x } from "./x";\r\nexport const p = repo;\r\n`);
    expect(p.files["src/ui/deep/card.ts"]).toBe(`import { repo } from '../../data/index';\n`);
    // Excepted: an exception says it may stay.
    expect(p.files["src/ui/legacy.ts"]).toBeUndefined();
    expect(fixPrBody(p)).toContain("2 imports in 2 files");
  });

  it("rewrites nothing when some code cannot be read, and holds a pull request to its size", () => {
    expect(plan({ ...files, "src/ui/broken.ts": "import {" })).toMatchObject({ fixed: [], unchecked: ["src/ui/broken.ts"] });
    const many = Object.fromEntries(Array.from({ length: MAX_FIXES + 3 }, (_, i) => [`src/ui/f${i}.ts`, `import "../data/repo";\n`]));
    const big = plan({ ...files, ...many });
    expect(big.fixed).toHaveLength(MAX_FIXES);
    expect(big.more).toBe(5);
    expect(fixPrBody(big)).toContain("5 more can be rewritten");
  });
});
