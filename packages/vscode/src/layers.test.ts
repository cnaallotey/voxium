import { describe, expect, it } from "vitest";
import type { Architecture } from "@voxium/core";
import { layerOrder } from "./layers.js";

const arch = {
  version: 1,
  modules: {
    cli: { paths: ["packages/cli/**"] },
    platform: { paths: ["packages/platform/**"] },
    core: { paths: ["packages/core/**"] },
    vscode: { paths: ["packages/vscode/**"] },
    loose: { paths: ["tools/**"] },
  },
  layers: ["vscode", "cli", "platform", "core"],
  rules: [
    { id: "LAYER01", type: "layers", severity: "block", description: "Layers.", rationale: "A fixed direction keeps lower layers reusable." },
    { id: "DENY01", type: "deny_dependency", from: "vscode", to: "platform", severity: "block", description: "No platform.", rationale: "The editor never needs the web app." },
  ],
  exceptions: [],
} as unknown as Architecture;

describe("layerOrder", () => {
  it("lists the layers top to bottom with the rule and its reason", () => {
    const l = layerOrder(arch);
    expect(l.order).toBe("vscode > cli > platform > core");
    expect(l.text).toContain("Layers, top to bottom: vscode > cli > platform > core.");
    expect(l.text).toContain("(LAYER01)");
    expect(l.text).toContain("Why: A fixed direction keeps lower layers reusable.");
    expect(l.markdown).toContain("`vscode` › `cli` › `platform` › `core`");
  });

  it("says what a file may and must not import, by the layers", () => {
    const l = layerOrder(arch, "packages/platform/src/app.ts");
    expect(l.module).toBe("platform");
    expect(l.mayImport).toEqual(["platform", "core"]);
    expect(l.mustNotImport).toEqual([
      { module: "vscode", rule: "LAYER01" },
      { module: "cli", rule: "LAYER01" },
    ]);
    expect(l.text).toContain("This file is in platform. It may import platform, core. It must not import vscode (LAYER01), cli (LAYER01).");
  });

  it("adds what a deny_dependency rule forbids, even below the module", () => {
    const l = layerOrder(arch, "packages/vscode/src/extension.cts");
    expect(l.mayImport).toEqual(["vscode", "cli", "platform", "core"]);
    expect(l.mustNotImport).toEqual([{ module: "platform", rule: "DENY01" }]);
    expect(l.markdown).toContain("It must not import `platform` (DENY01).");
  });

  it("says when a module is in no layer, or a file in no module", () => {
    expect(layerOrder(arch, "tools/x.ts").text).toContain("loose is in no layer, so the layer rule does not limit it.");
    const none = layerOrder(arch, "README.ts");
    expect(none.module).toBeNull();
    expect(none.text).toContain("This file is in no module");
  });

  it("says when there is no layer rule at all", () => {
    const flat = { ...arch, rules: [] } as unknown as Architecture;
    expect(layerOrder(flat, "packages/core/a.ts").text).toContain("no layer rule");
    expect(layerOrder(flat, "packages/core/a.ts").mustNotImport).toEqual([]);
  });
});
