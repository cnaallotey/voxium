#!/usr/bin/env node
/**
 * Builds the npm package of the CLI in packages/cli/.publish: one bundled file with @voxium/core inside it, so only
 * the package "voxium" is published. The workspace's own package.json and the lockfile are left alone.
 *
 *   npm run build -w @voxium/core && node packages/cli/scripts/package.mjs 0.1.0
 *   npm publish packages/cli/.publish
 *
 * esbuild comes from the workspace (vitest brings it).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version ?? "")) {
  console.error("Give the version to publish, such as: node packages/cli/scripts/package.mjs 0.1.0");
  process.exit(1);
}

const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const core = path.resolve(cli, "../core");
const out = path.join(cli, ".publish");
const read = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const cliPkg = read(path.join(cli, "package.json"));
const corePkg = read(path.join(core, "package.json"));

if (!fs.existsSync(path.join(core, "dist/index.js"))) {
  console.error("Build @voxium/core first: npm run build -w @voxium/core");
  process.exit(1);
}

// What the bundle still imports from npm: the CLI's own packages and core's, without core itself.
const dependencies = { ...corePkg.dependencies, ...cliPkg.dependencies };
delete dependencies["@voxium/core"];

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "dist"), { recursive: true });

await build({
  entryPoints: [path.join(cli, "src/cli.ts")],
  outfile: path.join(out, "dist/cli.js"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  external: Object.keys(dependencies).flatMap((d) => [d, `${d}/*`]),
  define: { __VOXIUM_VERSION__: JSON.stringify(version) },
  legalComments: "none",
  logLevel: "warning",
});
fs.chmodSync(path.join(out, "dist/cli.js"), 0o755);

const bundle = fs.readFileSync(path.join(out, "dist/cli.js"), "utf8");
if (/from\s+["']@voxium\/core/.test(bundle)) {
  console.error("The bundle still imports @voxium/core.");
  process.exit(1);
}

const pkg = {
  name: "voxium",
  version,
  description: "Keep developers and coding agents inside your architecture: rules in CLAUDE.md and AGENTS.md, an MCP server, and checks for CI and pre-commit.",
  keywords: ["architecture", "coding-agents", "mcp", "claude-code", "cursor", "lint", "imports", "monorepo"],
  homepage: "https://voxium.clientra.tech",
  license: "SEE LICENSE IN LICENSE",
  author: "clientraTech <charlesallotey@clientra.tech>",
  type: "module",
  bin: { voxium: "dist/cli.js" },
  files: ["dist", "LICENSE", "README.md"],
  engines: { node: ">=20" },
  dependencies,
};
fs.writeFileSync(path.join(out, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
for (const f of ["README.md", "LICENSE"]) fs.copyFileSync(path.join(cli, "npm", f), path.join(out, f));

console.log(`voxium@${version} is ready in ${path.relative(process.cwd(), out)} (${Math.round(bundle.length / 1024)} KB).`);
