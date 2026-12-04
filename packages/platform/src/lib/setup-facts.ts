import { assignModules, type Architecture, type ProjectGraph } from "@voxium/core";

/**
 * What a setup draft knows about the code beyond the inferred rules, for the AI setup assistant: how big each module is,
 * which modules import which and how often, the outside packages each module uses most, and kinds of files that call
 * for rules of their own. Names, paths and counts only, never code.
 */
export interface SetupFacts {
  /** Source files a module has, by module. */
  files: Record<string, number>;
  /** Imports from one module to another, most first: [from, to, count]. */
  imports: Array<[string, string, number]>;
  /** The outside packages a module imports most, by module. */
  packages: Record<string, string[]>;
  /** Kinds of files found: "terraform", "sql", "docker", "kubernetes", "prisma", "openapi", "proto". */
  markers: string[];
}

const MAX_IMPORT_PAIRS = 60;
const MAX_PACKAGES = 8;
const MARKERS: Array<[string, RegExp]> = [
  ["terraform", /\.tf$/i],
  ["sql", /\.sql$/i],
  ["docker", /(^|\/)(Dockerfile[^/]*|docker-compose[^/]*\.ya?ml|compose\.ya?ml)$/i],
  ["kubernetes", /(^|\/)(k8s|kubernetes|helm|charts)\//i],
  ["prisma", /\.prisma$/i],
  ["openapi", /(^|\/)(openapi|swagger)[^/]*\.(ya?ml|json)$/i],
  ["proto", /\.proto$/i],
];

export function setupFacts(arch: Architecture, graph: Pick<ProjectGraph, "files" | "edges">, paths: string[]): SetupFacts {
  const owner = assignModules(arch, graph.files);
  const files: Record<string, number> = {};
  for (const m of Object.keys(arch.modules)) files[m] = 0;
  for (const f of graph.files) {
    const m = owner.get(f);
    if (m !== undefined && Object.hasOwn(files, m)) files[m]++;
  }
  const pairs = new Map<string, [string, string, number]>();
  const pkgs = new Map<string, Map<string, number>>();
  for (const e of graph.edges) {
    const from = owner.get(e.from);
    if (from === undefined) continue;
    if (e.to !== undefined) {
      const to = owner.get(e.to);
      if (to === undefined || to === from) continue;
      const key = `${from}\u0000${to}`;
      const pair = pairs.get(key) ?? [from, to, 0];
      pair[2]++;
      pairs.set(key, pair);
    } else if (e.pkg) {
      const counts = pkgs.get(from) ?? new Map<string, number>();
      counts.set(e.pkg, (counts.get(e.pkg) ?? 0) + 1);
      pkgs.set(from, counts);
    }
  }
  const packages: Record<string, string[]> = {};
  for (const [m, counts] of pkgs) {
    packages[m] = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, MAX_PACKAGES).map(([p]) => p);
  }
  const markers = MARKERS.filter(([, re]) => paths.some((p) => re.test(p))).map(([name]) => name);
  return {
    files,
    imports: [...pairs.values()].sort((a, b) => b[2] - a[2] || (a[0] + a[1] < b[0] + b[1] ? -1 : 1)).slice(0, MAX_IMPORT_PAIRS),
    packages,
    markers,
  };
}
