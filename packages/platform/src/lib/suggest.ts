import type { Architecture, FileMap, ProjectGraph, Violation } from "@voxium/core";

/**
 * A change GitHub can apply with one click: the line of the violating import, rewritten. It holds a line of the pull
 * request's code, so it is only ever used to write a comment, never stored.
 */
export interface Suggestion {
  line: number;
  text: string;
  /** The entry the import goes through instead. */
  entry: string;
}

const SOURCE_EXT = /\.(?:[cm]?[jt]sx?|vue)$/;
const wild = (glob: string) => /[*?]/.test(glob);

function dirname(p: string): string {
  const i = p.lastIndexOf("/");
  return i === -1 ? "" : p.slice(0, i);
}

/** The relative module name from a file's folder to another file, as an import without an ending writes it. */
export function relativeSpecifier(fromFile: string, toFile: string): string {
  const from = dirname(fromFile).split("/").filter(Boolean);
  const to = toFile.replace(SOURCE_EXT, "").split("/");
  let same = 0;
  while (same < from.length && same < to.length - 1 && from[same] === to[same]) same++;
  const up = from.length - same;
  const rest = to.slice(same).join("/");
  return up === 0 ? `./${rest}` : `${"../".repeat(up)}${rest}`;
}

/**
 * The one-click fix of a public_api violation: an import of a module's internal file, written as a relative name without
 * an ending, pointed at the module's entry instead, when the rule names an entry that is a file of the tree. Null for
 * anything else, so that no suggestion is a guess about code it cannot see.
 */
export function suggestFix(v: Pick<Violation, "id" | "ruleId" | "file" | "line">, arch: Architecture, graph: ProjectGraph, files: FileMap): Suggestion | null {
  const rule = arch.rules.find((r) => r.id === v.ruleId);
  // Python imports are not quoted names with paths, and a Ruby or Dart file may mean more by one than an import (load, part).
  if (!rule || rule.type !== "public_api" || !v.line || /\.(?:py|rb|rake|dart)$/.test(v.file)) return null;
  // <rule>:<from>-><to>, a direct import. One through a file outside the modules has "=>" and is not rewritten.
  const key = v.id.slice(v.ruleId.length + 1);
  if (key.includes("=>")) return null;
  const arrow = key.indexOf("->");
  if (arrow === -1 || key.slice(0, arrow) !== v.file) return null;
  const target = key.slice(arrow + 2);
  const edge = graph.edges.find((e) => e.from === v.file && e.line === v.line && e.to === target);
  if (!edge || !edge.specifier.startsWith(".") || SOURCE_EXT.test(edge.specifier)) return null;
  const entry = rule.entries.find((g) => !wild(g) && Object.hasOwn(files, g));
  if (!entry) return null;
  const text = files[v.file]?.split("\n")[v.line - 1]?.replace(/\r$/, "");
  if (text === undefined) return null;
  const quoted = [`"${edge.specifier}"`, `'${edge.specifier}'`].filter((q) => text.includes(q));
  if (quoted.length !== 1 || text.split(quoted[0]).length !== 2) return null;
  const quote = quoted[0][0];
  const next = relativeSpecifier(v.file, entry);
  if (next === edge.specifier) return null;
  return { line: v.line, text: text.replace(quoted[0], `${quote}${next}${quote}`), entry };
}

/** A fenced block of a suggested change, with a fence longer than any run of backticks in the text. */
export function suggestionBlock(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}suggestion\n${text}\n${fence}`;
}
