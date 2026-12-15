#!/usr/bin/env node
/**
 * Bundles the engine the plugin runs with Node into one file, from the sources of packages/core and packages/vscode, so
 * nothing has to be built first. Gradle runs this; by hand: node packages/jetbrains/engine/bundle.mjs <output file>.
 *
 * esbuild comes from the workspace (vitest brings it), as for packages/cli/scripts/package.mjs.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(process.argv[2] ?? path.join(here, "dist/voxium-engine.mjs"));
const core = (file) => path.resolve(here, "../../core/src", file);

await build({
  entryPoints: [path.join(here, "src/main.ts")],
  outfile: out,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  alias: { "@voxium/core/node": core("node.ts"), "@voxium/core": core("index.ts") },
  // The CommonJS packages inside (yaml) call require for Node's own modules, which an ES module does not have.
  banner: { js: 'import { createRequire as voxiumRequire } from "node:module"; const require = voxiumRequire(import.meta.url);' },
  minify: true,
  legalComments: "none",
  logLevel: "warning",
});
console.log(out);
