import { changeCoupling, changesWith, inferArchitecture, MAX_FILES_PER_COMMIT, MIN_TOGETHER, type Architecture, type ProjectGraph } from "@voxium/core";
import { ARCH_FILE, buildGraph, gitHistory, loadArchitecture, readIfExists } from "@voxium/core/node";
import path from "node:path";
import { print } from "./output.js";

/*
 * voxium coupling: what changes together in the git history, by module and by file, and the module pairs that change
 * together with no import between them.
 */

export interface CouplingArgs {
  root: string;
  format: string;
  maxCommits?: number;
  since?: string;
  file?: string;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** The architecture of the repository, or the inferred one when it has none yet. */
export function architectureOf(root: string): { arch: Architecture; graph: ProjectGraph; inferred: boolean } {
  if (readIfExists(root, ARCH_FILE) === undefined) {
    const graph = buildGraph(root);
    return { arch: inferArchitecture(graph).architecture, graph, inferred: true };
  }
  const arch = loadArchitecture(root);
  return { arch, graph: buildGraph(root, { aliases: arch.aliases, modules: arch.modules }), inferred: false };
}

export function runCoupling(args: CouplingArgs): number {
  if (args.format !== "text" && args.format !== "json") throw new Error("coupling prints text or json.");
  const commits = gitHistory(args.root, { max: args.maxCommits, since: args.since });
  if (!commits.length) {
    console.error("No commits to read: run it inside a git repository with some history.");
    return 1;
  }
  const { arch, graph, inferred } = architectureOf(args.root);
  if (inferred && args.format === "text") console.error(`No ${ARCH_FILE} yet: using the modules Voxium infers.`);

  if (args.file) {
    const given = path.isAbsolute(args.file) ? path.relative(path.resolve(args.root), args.file) : args.file;
    const file = given.replace(/\\/g, "/").replace(/^\.\//, "");
    if (!file || file.startsWith("../")) throw new Error(`--file must be a file inside ${args.root}.`);
    const res = changesWith(commits, file, graph, { ignore: arch.ignore });
    if (args.format === "json") console.log(JSON.stringify(res, null, 2));
    else {
      print(`${file} changed in ${res.commits} of the ${commits.length} commits read.`);
      if (!res.changesWith.length) console.log(`No file changed with it in ${MIN_TOGETHER} commits or more.`);
      for (const c of res.changesWith) print(`  ${c.file}: ${c.together} commits together (${pct(c.confidence)})${c.imports === "none" ? ", no import between them" : c.imports === "imports" ? ", which it imports" : ", which imports it"}`);
    }
    return 0;
  }

  const report = changeCoupling(commits, arch, graph, { limit: 20 });
  if (args.format === "json") {
    console.log(JSON.stringify(report, null, 2));
    return 0;
  }
  console.log(`Read ${report.commits} commits${report.skipped ? `, and left out ${report.skipped} that changed more than ${MAX_FILES_PER_COMMIT} files` : ""}.`);
  if (report.hidden.length) {
    console.log("\nModules that change together without importing each other (hidden coupling):");
    for (const m of report.hidden) print(`  ${m.a} + ${m.b}: ${m.together} commits together (${pct(m.confidence)})`);
    console.log("  They may share data, a format or copied code. Merge them, or move what they share into a module both import.");
  }
  if (report.modules.length) {
    console.log("\nModules that change together:");
    for (const m of report.modules.slice(0, 20)) {
      const dep = m.dependency === "none" ? "no imports between them" : m.dependency === "both" ? "they import each other" : m.dependency === "a->b" ? `${m.a} imports ${m.b}` : `${m.b} imports ${m.a}`;
      print(`  ${m.a} + ${m.b}: ${m.together} commits (${pct(m.confidence)}), ${dep}`);
    }
  } else console.log(`\nNo two modules changed together in ${MIN_TOGETHER} commits or more.`);
  if (report.files.length) {
    console.log("\nFiles that change together:");
    for (const f of report.files) print(`  ${f.a} + ${f.b}: ${f.together} commits (${pct(f.confidence)})`);
  }
  console.log("\nFor one file: voxium coupling --file <path>");
  return 0;
}
