import { describe, expect, it } from "vitest";
import { buildSetupFiles, renderWorkflow, WORKFLOW_FILE_PATH } from "@voxium/core";
import { filesToRegenerate } from "./regenerate";

const ARCH = {
  version: 1 as const,
  modules: { ui: { paths: ["src/ui/**"] }, data: { paths: ["src/data/**"] } },
  layers: ["ui", "data"],
  rules: [{ id: "LAYER01", type: "layers" as const, description: "d", rationale: "r", severity: "block" as const }],
  exceptions: [],
};

describe("filesToRegenerate", () => {
  const setup = (codeScanning: boolean) => buildSetupFiles({ arch: ARCH, baseline: [], cliPackage: "voxium@1.2.3", codeScanning });
  const rulesOf = (files: Record<string, string>) => ({ "voxium/architecture.json": files["voxium/architecture.json"], "voxium/baseline.json": files["voxium/baseline.json"], [WORKFLOW_FILE_PATH]: files[WORKFLOW_FILE_PATH] });

  it("keeps a workflow that uploads to code scanning as it is", () => {
    const files = setup(true);
    expect(filesToRegenerate(rulesOf(files), files, [])[WORKFLOW_FILE_PATH]).toBeUndefined();
  });

  it("does not add code scanning to a workflow without it", () => {
    const files = setup(false);
    expect(filesToRegenerate(rulesOf(files), files, [])[WORKFLOW_FILE_PATH]).toBeUndefined();
    const stale = { ...files, [WORKFLOW_FILE_PATH]: `${renderWorkflow("voxium@1.2.3")}# edited\n` };
    expect(filesToRegenerate(rulesOf(stale), stale, [])[WORKFLOW_FILE_PATH]).not.toContain("upload-sarif");
  });
});
