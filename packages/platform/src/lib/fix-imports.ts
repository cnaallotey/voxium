import { checkArchitecture, uncheckedPaths, type Architecture, type FileMap } from "@voxium/core";
import { graphWithUnread, unreadPaths } from "./analysis";
import { code } from "./markdown";
import { suggestFix } from "./suggest";

export const FIX_BRANCH = "voxium/fix-imports";
/** The most imports one pull request rewrites, so that it stays something a person can review. */
export const MAX_FIXES = 200;

export interface FixPlan {
  /** The files that change, with their new text. */
  files: Record<string, string>;
  /** Each import rewritten. */
  fixed: Array<{ file: string; line: number; ruleId: string; entry: string }>;
  /** How many more could be rewritten than this pull request holds. */
  more: number;
  /** Code that could not be read, so nothing is planned. */
  unchecked: string[];
}

/**
 * Every import of a branch that skips a module's entry and can be pointed at it, as the one-click suggestions on pull
 * requests do: public_api violations, new or accepted as debt, of relative imports without an ending, where the rule
 * names an entry that is a file. Excepted ones are left alone, since an exception says they may stay. Only the quoted
 * name on that line changes.
 */
export function planImportFixes(files: FileMap, treePaths: string[], arch: Architecture): FixPlan {
  const unread = unreadPaths(treePaths, files);
  const graph = graphWithUnread(files, unread, treePaths, arch);
  const unchecked = uncheckedPaths(graph, [...unread, ...graph.unparsed.map((u) => u.file)], arch.ignore);
  if (unchecked.length) return { files: {}, fixed: [], more: 0, unchecked };
  const result = checkArchitecture(arch, graph, { baseline: [] });
  const lines = new Map<string, string[]>();
  const fixed: FixPlan["fixed"] = [];
  const done = new Set<string>();
  let more = 0;
  for (const v of result.violations) {
    if (v.excepted) continue;
    const fix = suggestFix(v, arch, graph, files);
    if (!fix) continue;
    // One rewrite a line: two violations of one import would rewrite it twice.
    const at = `${v.file}:${fix.line}`;
    if (done.has(at)) continue;
    if (fixed.length === MAX_FIXES) {
      more++;
      continue;
    }
    done.add(at);
    const text = lines.get(v.file) ?? files[v.file].split("\n");
    const cr = text[fix.line - 1].endsWith("\r") ? "\r" : "";
    text[fix.line - 1] = fix.text + cr;
    lines.set(v.file, text);
    fixed.push({ file: v.file, line: fix.line, ruleId: v.ruleId, entry: fix.entry });
  }
  return { files: Object.fromEntries([...lines].map(([f, t]) => [f, t.join("\n")])), fixed, more, unchecked: [] };
}

/** The description of the pull request that rewrites the imports. */
export function fixPrBody(plan: FixPlan): string {
  const files = new Set(plan.fixed.map((f) => f.file));
  return [
    `Points ${plan.fixed.length} import${plan.fixed.length === 1 ? "" : "s"} in ${files.size} file${files.size === 1 ? "" : "s"} at the entries their modules' public API rules name, instead of the files behind them.`,
    "",
    ...plan.fixed.map((f) => `* ${code(`${f.file}:${f.line}`)} now imports through ${code(f.entry)} (${code(f.ruleId)})`),
    ...(plan.more ? ["", `${plan.more} more can be rewritten the same way after this one is merged.`] : []),
    "",
    "Only the quoted module name on each line changes. Check that each entry exports what the file uses, and let your tests run: Voxium cannot see that.",
  ].join("\n");
}
