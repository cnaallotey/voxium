import { describe, expect, it } from "vitest";
import { diffParts, numberedPatch, parseUnifiedDiff } from "./review.js";

describe("reading a git diff", () => {
  it("takes the new path and the hunks of each file, and leaves out deleted and binary files", () => {
    const text = [
      "diff --git a/src/a.ts b/src/a.ts",
      "index 1..2 100644",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -1,2 +1,3 @@",
      " x",
      "+++y",
      "--z",
      "\\ No newline at end of file",
      "diff --git a/gone.ts b/gone.ts",
      "deleted file mode 100644",
      "--- a/gone.ts",
      "+++ /dev/null",
      "@@ -1 +0,0 @@",
      "-bye",
      "diff --git a/img.png b/img.png",
      "Binary files a/img.png and b/img.png differ",
      'diff --git "a/caf\\303\\251 \\"x\\".ts" "b/caf\\303\\251 \\"x\\".ts"',
      "new file mode 100644",
      "--- /dev/null",
      '+++ "b/caf\\303\\251 \\"x\\".ts"',
      "@@ -0,0 +1 @@",
      "+hi",
      "",
    ].join("\n");
    expect(parseUnifiedDiff(text)).toEqual([
      { filename: "src/a.ts", patch: "@@ -1,2 +1,3 @@\n x\n+++y\n--z" },
      { filename: 'café "x".ts', patch: "@@ -0,0 +1 @@\n+hi" },
    ]);
  });

  it("budgets parts on the diff as it is sent, with line numbers", () => {
    const patch = `@@ -0,0 +1,10 @@\n${"+a\n".repeat(10)}`.trimEnd();
    expect(numberedPatch(patch).length).toBeGreaterThan(patch.length);
    const size = numberedPatch(patch).length + 1;
    expect(diffParts([{ filename: "a", patch }], size, 1).parts).toHaveLength(1);
    expect(diffParts([{ filename: "a", patch }], patch.length + 1, 1).omitted).toBe(1);
  });
});
