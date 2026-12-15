import { describe, expect, it } from "vitest";
import type { Violation } from "@voxium/core";
import { byFile, formatMessage, importRange, levelOf, relativeSpecifier, savedIds, summaryText, toFindings, unreadFindings } from "./findings.js";

const violation = (over: Partial<Violation> = {}): Violation => ({
  id: "LAYER01:src/data/db.ts->src/ui/page.ts",
  ruleId: "LAYER01",
  severity: "block",
  file: "src/data/db.ts",
  line: 3,
  message: "data imports ui, which is above it.",
  fix: "Move the shared code down, or pass it in.",
  rationale: "A fixed direction keeps lower layers reusable.",
  ...over,
});

describe("levels", () => {
  it("makes a blocking rule an error, a warning rule a warning and accepted debt information", () => {
    expect(levelOf("block")).toBe("error");
    expect(levelOf("warn")).toBe("warning");
    expect(levelOf("block", true)).toBe("information");
    expect(levelOf("warn", true)).toBe("information");
  });
});

describe("toFindings", () => {
  it("keeps the rule id, severity, why and fix, and counts lines from 0", () => {
    const [f] = toFindings([violation()]);
    expect(f).toMatchObject({
      file: "src/data/db.ts",
      line: 2,
      onLine: true,
      rule: "LAYER01",
      severity: "block",
      level: "error",
      why: "A fixed direction keeps lower layers reusable.",
      fix: "Move the shared code down, or pass it in.",
      accepted: false,
      fresh: false,
    });
  });

  it("puts a finding about the whole file on its first line", () => {
    const [f] = toFindings([violation({ ruleId: "SIZE01", severity: "warn", line: undefined, id: "SIZE01:big.ts", file: "big.ts" })]);
    expect(f).toMatchObject({ line: 0, onLine: false, level: "warning", rule: "SIZE01" });
  });

  it("never shows excepted violations, and shows accepted debt only when asked, as information", () => {
    const list = [violation({ excepted: true, id: "a" }), violation({ baseline: true, id: "b" })];
    expect(toFindings(list)).toEqual([]);
    const shown = toFindings(list, { showAccepted: true });
    expect(shown.map((f) => [f.id, f.level, f.accepted])).toEqual([["b", "information", true]]);
  });

  it("marks what the saved files do not have as fresh, and nothing when there are no unsaved changes", () => {
    const list = [violation({ id: "old" }), violation({ id: "new", line: 5 })];
    expect(toFindings(list).some((f) => f.fresh)).toBe(false);
    const fresh = toFindings(list, { saved: new Set(["old"]) });
    expect(fresh.map((f) => [f.id, f.fresh])).toEqual([
      ["old", false],
      ["new", true],
    ]);
  });

  it("never calls accepted debt fresh, so a baseline id that is not in the saved ids stays quiet", () => {
    const list = [violation({ id: "debt", baseline: true })];
    expect(toFindings(list, { showAccepted: true, saved: new Set() })[0].fresh).toBe(false);
  });

  it("sorts by file, then line", () => {
    const list = [violation({ id: "2", file: "b.ts", line: 1 }), violation({ id: "3", file: "a.ts", line: 9 }), violation({ id: "1", file: "a.ts", line: 2 })];
    expect(toFindings(list).map((f) => f.id)).toEqual(["1", "3", "2"]);
    expect([...byFile(toFindings(list)).keys()]).toEqual(["a.ts", "b.ts"]);
  });

  it("knows the shown violations of the saved files as saved, not the excepted or accepted ones", () => {
    expect([...savedIds([violation({ id: "a" }), violation({ id: "b", excepted: true }), violation({ id: "c", baseline: true })])]).toEqual(["a"]);
  });
});

describe("messages", () => {
  it("says what is wrong, why and how to fix it", () => {
    const [f] = toFindings([violation()]);
    expect(formatMessage(f)).toBe(
      "data imports ui, which is above it.\nWhy: A fixed direction keeps lower layers reusable.\nFix: Move the shared code down, or pass it in.",
    );
  });

  it("says when a just typed import breaks a rule, with the entry files to import instead", () => {
    const [f] = toFindings([violation({ id: "x" })], { saved: new Set() });
    f.useInstead = ["src/data/index.ts"];
    const text = formatMessage(f);
    expect(text.startsWith("New import breaks a rule: data imports ui")).toBe(true);
    expect(text).toContain("Import instead: src/data/index.ts");
  });

  it("says when a violation is accepted debt", () => {
    const [f] = toFindings([violation({ baseline: true })], { showAccepted: true });
    expect(formatMessage(f).startsWith("Accepted debt: ")).toBe(true);
  });

  it("reports a file that cannot be read as an error, since the check cannot vouch for it", () => {
    const [f] = unreadFindings([{ file: "src/a.ts", reason: "Unexpected token (3:4)" }]);
    expect(f).toMatchObject({ rule: "VOXIUM-UNREAD", level: "error", file: "src/a.ts", line: 0, onLine: false });
    expect(f.message).toContain("Unexpected token (3:4)");
  });

  it("sums up for the status bar and the check command", () => {
    expect(summaryText([])).toBe("No architecture violations.");
    const list = toFindings([violation({ id: "a" }), violation({ id: "b", severity: "warn" }), violation({ id: "c", severity: "warn", file: "x.ts" })]);
    expect(summaryText(list)).toBe("1 blocking and 2 warnings in 2 files.");
  });
});

describe("importRange", () => {
  it("underlines the module name of an import", () => {
    const line = 'import { page } from "../ui/page.js";';
    const r = importRange(line);
    expect(line.slice(r.start, r.end)).toBe("../ui/page.js");
    const py = "  from app.ui import page";
    const p = importRange(py);
    expect(py.slice(p.start, p.end)).toBe("from app.ui import page");
  });

  it("underlines the whole line when it is empty of code", () => {
    expect(importRange("")).toEqual({ start: 0, end: 0 });
  });
});

describe("relativeSpecifier", () => {
  it("keeps the .js ending of ESM TypeScript, naming a .ts file by its output", () => {
    expect(relativeSpecifier("src/ui/page.ts", "src/data/index.ts", "../data/internal/rows.js")).toBe("../data/index.js");
    expect(relativeSpecifier("src/ui/page.ts", "src/data/api.mts", "../data/x.js")).toBe("../data/api.mjs");
    expect(relativeSpecifier("src/ui/page.ts", "src/ui/parts/a.tsx", "./x.js")).toBe("./parts/a.js");
  });

  it("leaves the ending off when the import it replaces had none, and names a folder by its index", () => {
    expect(relativeSpecifier("src/ui/page.ts", "src/data/index.ts", "../data/internal/rows")).toBe("../data");
    expect(relativeSpecifier("src/ui/page.ts", "src/data/api.ts", "../data/internal/rows")).toBe("../data/api");
    expect(relativeSpecifier("page.ts", "lib/x.ts", "./y")).toBe("./lib/x");
  });

  it("keeps a .ts ending as it is", () => {
    expect(relativeSpecifier("src/ui/page.ts", "src/data/index.ts", "../data/rows.ts")).toBe("../data/index.ts");
  });
});
