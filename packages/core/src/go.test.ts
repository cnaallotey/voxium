import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildGraphFromFiles, checkArchitecture, failing, inferArchitecture, isConfigPath, unparsedFiles, type Architecture } from "./index.js";
import { goContext, parseGoMod, parseGoWork, scanGo } from "./go.js";
import { buildGraph, buildGraphBefore } from "./node.js";
import { checkChange, checkImport } from "./tools.js";

const paths = (code: string) => scanGo(code).imports.map((i) => i.path);

describe("reading Go imports", () => {
  it("finds single imports and blocks, with names, dots and blanks, on their lines", () => {
    const code = [
      "package main",
      "",
      'import "fmt"',
      "import (",
      '\tstr "strings"',
      '\t. "example.com/app/internal/dot"',
      '\t_ "example.com/app/internal/side"',
      "\t`example.com/app/internal/raw`",
      '\t"example.com/app/internal/\\x64ata"',
      ")",
      'import ("os"; "io")',
      "import",
      "\t`next/line`",
    ].join("\n");
    expect(scanGo(code).imports).toEqual([
      { path: "fmt", line: 3 },
      { path: "strings", line: 5 },
      { path: "example.com/app/internal/dot", line: 6 },
      { path: "example.com/app/internal/side", line: 7 },
      { path: "example.com/app/internal/raw", line: 8 },
      { path: "example.com/app/internal/data", line: 9 },
      { path: "os", line: 11 },
      { path: "io", line: 11 },
      { path: "next/line", line: 13 },
    ]);
  });

  it("never takes a string, a raw string, a rune or a comment for an import", () => {
    const code = [
      "package main",
      '// import "evil/one"',
      '/* import "evil/two"',
      '   */ var s = "import \\"evil/three\\""',
      'var r = `',
      'import "evil/four"',
      '`',
      "var c = '\"'",
      'import "real"',
    ].join("\n");
    expect(paths(code)).toEqual(["real"]);
    expect(scanGo(code).imports[0].line).toBe(9);
  });

  it("is an error, never a pass, for code it cannot read to its end", () => {
    for (const bad of ['import "unclosed', "/* never closed", "var s = `raw", 'import (\n"a"\n', 'import "a\\q"', "import x", 'import "a b"'])
      expect(scanGo(`package p\n${bad}`).unparsed, bad).toBeDefined();
  });

  it("marks plugins and links to another package's names as opaque", () => {
    expect(scanGo('package p\nimport "plugin"').opaque.map((o) => o.line)).toEqual([2]);
    expect(scanGo("package p\n\n//go:linkname now runtime.nanotime\nfunc now() int64").opaque.map((o) => o.line)).toEqual([3]);
    expect(scanGo('package p\n// a go:linkname in words\nvar s = "//go:linkname x y"').opaque).toEqual([]);
  });

  it("reads the module path and the local replacements of go.mod", () => {
    const mod = ["module example.com/app // the app", "", "go 1.22", "replace example.com/lib => ./third_party/lib", "replace (", "\tgithub.com/x/y v1.0.0 => ../y", "\tgithub.com/a/b => github.com/c/b v1.2.0", ")"].join("\n");
    expect(parseGoMod(mod, "svc")).toEqual({
      module: "example.com/app",
      replace: [
        { from: "example.com/lib", dir: "svc/third_party/lib" },
        { from: "github.com/x/y", dir: "y" },
        { from: "github.com/a/b", to: "github.com/c/b" },
      ],
    });
    expect(parseGoMod("go 1.22", "")).toBeNull();
  });
});

const arch: Architecture = {
  version: 1,
  modules: { api: { paths: ["internal/api/**"] }, service: { paths: ["internal/service/**"] }, store: { paths: ["internal/store/**"] } },
  layers: ["api", "service", "store"],
  rules: [
    { id: "L1", type: "layers", severity: "block", description: "Down.", rationale: "r" },
    { id: "X1", type: "deny_external", module: "*", except: ["store"], packages: ["github.com/jackc/pgx"], severity: "block", description: "pgx in store.", rationale: "r" },
    { id: "O1", type: "no_opaque_imports", severity: "block", description: "No plugins.", rationale: "r" },
  ],
  exceptions: [],
};
const project = (over: Record<string, string> = {}) => ({
  "go.mod": "module example.com/app\n\ngo 1.22\n\nreplace example.com/shared => ./libs/shared\n",
  "cmd/app/main.go": 'package main\nimport "example.com/app/internal/api"\nfunc main() { api.Run() }\n',
  "internal/api/api.go": 'package api\nimport (\n\t"net/http"\n\t"example.com/app/internal/service"\n)\n',
  "internal/api/api_test.go": 'package api\nimport "testing"\n',
  "internal/service/service.go": 'package service\nimport "example.com/app/internal/store"\n',
  "internal/store/store.go": 'package store\nimport "github.com/jackc/pgx/v5/pgxpool"\n',
  "internal/store/query.go": "package store\n",
  ...over,
});
const ids = (files: Record<string, string>) => failing(checkArchitecture(arch, buildGraphFromFiles(files))).map((v) => v.id).sort();

describe("Go code checked by the rules", () => {
  it("passes code whose imports point down, and imports every non-test file of a package", () => {
    const g = buildGraphFromFiles(project());
    expect(ids(project())).toEqual([]);
    const to = g.edges.filter((e) => "to" in e && e.from === "internal/service/service.go").map((e) => (e as { to: string }).to).sort();
    expect(to).toEqual(["internal/store/query.go", "internal/store/store.go"]);
    expect(g.edges.some((e) => "to" in e && e.to === "internal/api/api_test.go")).toBe(false);
  });

  it("fails an upward import, a denied module by its path prefix, and a plugin", () => {
    expect(ids(project({ "internal/store/up.go": 'package store\nimport "example.com/app/internal/api"\n' }))).toEqual(["L1:internal/store/up.go->internal/api/"]);
    expect(ids(project({ "internal/api/db.go": 'package api\nimport "github.com/jackc/pgx/v5"\n' })).some((id) => id.startsWith("X1:"))).toBe(true);
    expect(ids(project({ "internal/api/load.go": 'package api\nimport "plugin"\n' })).some((id) => id.startsWith("O1:"))).toBe(true);
  });

  it("follows a local replace directive and a vendored package into the tree", () => {
    const g = buildGraphFromFiles(
      project({
        "libs/shared/go.mod": "module example.com/shared\n",
        "libs/shared/up.go": 'package shared\nimport "example.com/app/internal/api"\n',
        "internal/store/s2.go": 'package store\nimport "example.com/shared"\n',
        "vendor/github.com/x/y/y.go": "package y\n",
        "internal/service/v.go": 'package service\nimport "github.com/x/y"\n',
      }),
    );
    expect(g.edges.some((e) => "to" in e && e.from === "internal/store/s2.go" && e.to === "libs/shared/up.go")).toBe(true);
    expect(g.edges.some((e) => "to" in e && e.from === "internal/service/v.go" && e.to === "vendor/github.com/x/y/y.go")).toBe(true);
    expect(g.edges.some((e) => "pkg" in e && e.from === "internal/service/v.go" && e.pkg === "github.com/x/y")).toBe(true);
    // libs/shared is a module of its own: without a workspace, it imports the published app, a package from outside.
    expect(g.edges.some((e) => "pkg" in e && e.from === "libs/shared/up.go" && e.pkg === "example.com/app/internal/api")).toBe(true);
  });

  it("resolves the modules a go.work uses to their folders", () => {
    const files = project({
      "go.work": "go 1.22\n\nuse (\n\t.\n\t./libs/shared // the shared code\n)\n",
      "go.mod": "module example.com/app\n",
      "libs/shared/go.mod": "module example.com/shared\n",
      "libs/shared/up.go": 'package shared\nimport "example.com/app/internal/api"\n',
      "internal/store/s2.go": 'package store\nimport "example.com/shared"\n',
    });
    const g = buildGraphFromFiles(files);
    expect(g.edges.some((e) => "to" in e && e.from === "libs/shared/up.go" && e.to === "internal/api/api.go")).toBe(true);
    // Through the shared library outside every module, store reaches api: an upward import.
    expect(failing(checkArchitecture(arch, g)).some((v) => v.ruleId === "L1" && v.file === "internal/store/s2.go")).toBe(true);
    expect(unparsedFiles(buildGraphFromFiles(files, { paths: [...Object.keys(files).filter((p) => p !== "go.work"), "go.work"] })).length).toBe(0);
    const { "go.work": _, ...noWork } = files;
    expect(unparsedFiles(buildGraphFromFiles(noWork, { paths: [...Object.keys(noWork), "go.work"] })).map((u) => u.reason)).toContain("is in a workspace whose go.work could not be read");
  });

  it("makes a Go file with no go.mod above it, or one that cannot be read, an error of the check", () => {
    const { "go.mod": _, ...noMod } = project();
    expect(unparsedFiles(buildGraphFromFiles(noMod)).map((u) => u.file)).toContain("internal/api/api.go");
    const unreadMod = buildGraphFromFiles(noMod, { paths: [...Object.keys(noMod), "go.mod"] });
    expect(unparsedFiles(unreadMod).find((u) => u.file === "internal/api/api.go")?.reason).toMatch(/go.mod could not be read/);
  });

  it("proposes the packages under internal/ as modules", () => {
    const inferred = inferArchitecture(buildGraphFromFiles(project())).architecture;
    expect(Object.keys(inferred.modules).sort()).toEqual(["api", "service", "store"]);
    expect(inferred.layers).toEqual(["api", "service", "store"]);
  });

  it("let the MCP tools judge an import path as the package it loads", async () => {
    const { checkImport } = await import("./tools.js");
    const ctx = { arch, files: project(), baseline: [] };
    expect(checkImport(ctx, "internal/api/api.go", "example.com/app/internal/service").allowed).toBe(true);
    expect(checkImport(ctx, "internal/store/store.go", "example.com/app/internal/api").allowed).toBe(false);
    expect(checkImport(ctx, "internal/api/api.go", "github.com/jackc/pgx/v5").allowed).toBe(false);
    expect(checkImport(ctx, "internal/store/store.go", "github.com/jackc/pgx/v5").allowed).toBe(true);
  });
});

// The reviewer's architecture: store is below api, so store importing api fails L1.
const small: Architecture = {
  version: 1,
  modules: { api: { paths: ["api/**"] }, store: { paths: ["store/**"] } },
  layers: ["api", "store"],
  rules: [
    { id: "L1", type: "layers", severity: "block", description: "d", rationale: "r" },
    { id: "X1", type: "deny_external", module: "*", packages: ["github.com/jackc/pgx/v5"], severity: "block", description: "d", rationale: "r" },
  ],
  exceptions: [],
};
const fails = (files: Record<string, string>, arch: Architecture = small) => failing(checkArchitecture(arch, buildGraphFromFiles(files))).map((v) => v.id).sort();
const reasons = (files: Record<string, string>, opts = {}) => unparsedFiles(buildGraphFromFiles(files, opts)).map((u) => `${u.file} ${u.reason}`);
const app = { "go.mod": "module example.com/app\n", "api/api.go": "package api\n" };

describe("Go imports cannot be hidden from the check", () => {
  it("reads a Go or Python file that is a symlink to a file that is not source code, or makes it unparsed", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "voxium-go-"));
    const write = (rel: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), text);
    };
    write("go.mod", "module example.com/app\n");
    write("api/api.go", "package api\n");
    write("api/api.py", "X = 1\n");
    write("store/s.go", "package store\n");
    write("notes/hidden.txt", 'package store\nimport "example.com/app/api"\n');
    write("notes/hidden_py.txt", "import api.api\n");
    fs.symlinkSync("../notes/hidden.txt", path.join(root, "store/hidden.go"));
    fs.symlinkSync("../notes/hidden_py.txt", path.join(root, "store/hidden.py"));
    fs.symlinkSync("../notes/missing.txt", path.join(root, "store/gone.go"));
    const judge = (g: ReturnType<typeof buildGraph>) => ({
      failing: failing(checkArchitecture(small, g)).map((v) => v.id).sort(),
      unparsed: unparsedFiles(g).map((u) => `${u.file} ${u.reason}`),
    });
    const expected = {
      failing: ["L1:store/hidden.go->api/", "L1:store/hidden.py->api/api.py"],
      unparsed: ["store/gone.go is a symlink to a file that could not be read or is not in the project, so what it holds is not known"],
    };
    // Read from the disk, and from a commit.
    expect(judge(buildGraph(root))).toEqual(expected);
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, stdio: "ignore" });
    git("init", "-q");
    git("add", "-A");
    git("commit", "-q", "-m", "x");
    expect(judge(buildGraphBefore(root, "HEAD")!)).toEqual(expected);
    expect(judge(buildGraph(root))).toEqual(expected);
  });

  it("scans Go packages in a node_modules folder, and an import of Go files that were not read is unparsed", () => {
    const files = { ...app, "store/node_modules/x/x.go": 'package x\nimport "example.com/app/api"\n', "store/s.go": 'package store\nimport "example.com/app/store/node_modules/x"\n' };
    expect(buildGraphFromFiles(files, { paths: Object.keys(files) }).files).toContain("store/node_modules/x/x.go");
    expect(fails(files)).toEqual(["L1:store/node_modules/x/x.go->api/"]);
    const { "store/node_modules/x/x.go": _, ...unread } = files;
    expect(reasons(unread, { paths: Object.keys(files) })).toEqual(['store/s.go imports "example.com/app/store/node_modules/x", a package with Go files that were not read, such as store/node_modules/x/x.go']);
  });

  it("takes the longest module path of the main module, replace directives and the workspace, and reports one that names no folder", () => {
    const files = {
      "go.mod": "module example.com/app\nrequire example.com/app/shared v0.0.0\nreplace example.com/app/shared => ./libs/shared\n",
      "api/api.go": "package api\n",
      "libs/shared/go.mod": "module example.com/app/shared\nreplace example.com/app => ../..\n",
      "libs/shared/sh.go": 'package shared\nimport "example.com/app/api"\n',
      "store/s.go": 'package store\nimport "example.com/app/shared"\n',
    };
    expect(fails(files)).toEqual(["L1:store/s.go->libs/shared/=>api"]);
    const gone = { ...files, "go.mod": `${files["go.mod"]}replace example.com/app/gone => ./nothing\n`, "store/g.go": 'package store\nimport "example.com/app/gone/x"\n' };
    expect(reasons(gone)).toEqual(['store/g.go imports "example.com/app/gone/x", which is in module example.com/app/gone (replaced) but names no folder with Go files (nothing/x)']);
  });

  it("resolves replace targets . and .., and makes an absolute or Windows target unparsed", () => {
    const files = { ...app, "store/go.mod": "module example.com/store\nrequire example.com/app v0.0.0\nreplace example.com/app => ..\n", "store/s.go": 'package store\nimport "example.com/app/api"\n' };
    expect(fails(files)).toEqual(["L1:store/s.go->api/"]);
    expect(fails({ ...app, "store/go.mod": "module example.com/store\nreplace example.com/store/up => .\n", "store/up/u.go": 'package up\nimport "example.com/app/api"\n', "store/s.go": 'package store\nimport "example.com/store/up"\n' })).toEqual([]);
    for (const target of ["/home/ci/repo", "C:\\repo", ".\\api"]) {
      const bad = { ...files, "store/go.mod": `module example.com/store\nreplace example.com/app => ${target}\n` };
      expect(reasons(bad)[0], target).toMatch(/^store\/s.go imports "example.com\/app\/api", which a replace directive puts in .*(absolute or Windows path)/);
    }
    expect(reasons({ ...files, "store/go.mod": "module example.com/store\nreplace example.com/app => ../../elsewhere\n" })[0]).toMatch(/a folder outside the project/);
  });

  it("reads go.work as go.mod is read: use( and use\\t(, and its replace directives before those of go.mod", () => {
    expect(parseGoWork("go 1.22\nuse(\n\t./a\n)\nuse\t./b\nuse\t(\n\t\"./c\" // c\n)\n", "")).toEqual({ use: ["a", "b", "c"], replace: [] });
    const files = {
      "go.work": "go 1.22\nuse(\n\t.\n)\nreplace example.com/shared => ./libs/shared\n",
      "go.mod": "module example.com/app\nrequire example.com/shared v1.0.0\nreplace example.com/shared => ./libs/clean\n",
      "api/api.go": "package api\n",
      "libs/shared/go.mod": "module example.com/shared\nreplace example.com/app => ../..\n",
      "libs/shared/sh.go": 'package shared\nimport "example.com/app/api"\n',
      "libs/clean/go.mod": "module example.com/shared\n",
      "libs/clean/c.go": "package shared\n",
      "store/s.go": 'package store\nimport "example.com/shared"\n',
    };
    expect(fails(files)).toEqual(["L1:store/s.go->libs/shared/=>api"]);
  });

  it("keeps the package edge of a path that a replace directive or a workspace resolves, for deny_external", () => {
    const files = {
      "go.mod": "module example.com/app\nrequire github.com/jackc/pgx/v5 v5.0.0\nreplace github.com/jackc/pgx/v5 => ./third_party/pgx\n",
      "third_party/pgx/go.mod": "module github.com/jackc/pgx/v5\n",
      "third_party/pgx/pgx.go": "package pgx\n",
      "store/s.go": 'package store\nimport "github.com/jackc/pgx/v5"\n',
    };
    expect(fails(files)).toEqual(["X1:store/s.go->github.com/jackc/pgx/v5"]);
    // Replaced with another module path: both paths are packages.
    expect(fails({ ...app, "go.mod": "module example.com/app\nreplace example.com/fine => github.com/jackc/pgx/v5 v5.0.0\n", "store/s.go": 'package store\nimport "example.com/fine"\n' })).toEqual(["X1:store/s.go->github.com/jackc/pgx/v5"]);
  });

  it("makes a file unparsed when it imports a path of its module that names no package folder", () => {
    expect(reasons({ ...app, "store/s.go": 'package store\nimport "example.com/app/nope"\n' })).toEqual(['store/s.go imports "example.com/app/nope", which is in module example.com/app but names no folder with Go files (nope)']);
    // A folder with test files only has no package to import either.
    expect(reasons({ ...app, "lib/x_test.go": "package lib\n", "store/s.go": 'package store\nimport "example.com/app/lib"\n' })).toHaveLength(1);
  });

  it("works out the Go files of 40,000 paths in linear time", () => {
    const paths = Array.from({ length: 40_000 }, (_, i) => `big/f${i}.go`);
    const t = performance.now();
    expect(goContext(paths, () => undefined).byDir.get("big")).toHaveLength(40_000);
    expect(performance.now() - t).toBeLessThan(3000);
  });

  it("judges an import of a Go package once, by its folder, so a file added to the package is no new violation", () => {
    const up = { ...app, "api/b.go": "package api\n", "store/s.go": 'package store\nimport "example.com/app/api"\n' };
    expect(fails(up)).toEqual(["L1:store/s.go->api/"]);
    expect(fails({ ...up, "api/a0.go": "package api\n", "api/c.go": "package api\n" })).toEqual(["L1:store/s.go->api/"]);
    // Through a package outside every module, also once by its folder.
    const via = { ...app, "util/a.go": "package util\n", "util/b.go": 'package util\nimport "example.com/app/api"\n', "store/s.go": 'package store\nimport "example.com/app/util"\n' };
    expect(fails(via)).toEqual(["L1:store/s.go->util/=>api"]);
    expect(fails({ ...via, "util/c.go": 'package util\nimport "example.com/app/api"\n' })).toEqual(["L1:store/s.go->util/=>api"]);
    // Ids of other code keep their form.
    expect(fails({ "api/a.ts": "export {}", "store/s.ts": 'import "../api/a"' })).toEqual(["L1:store/s.ts->api/a.ts"]);
  });

  it("passes public_api when an entry is in the Go package folder an import loads", () => {
    const arch: Architecture = { ...small, rules: [{ id: "P1", type: "public_api", module: "store", entries: ["store/store.go"], severity: "block", description: "d", rationale: "r" }] };
    const files = { ...app, "store/store.go": "package store\n", "store/helper.go": "package store\n", "api/a.go": 'package api\nimport "example.com/app/store"\n' };
    expect(fails(files, arch)).toEqual([]);
    expect(fails({ ...files, "store/sub/x.go": "package sub\n", "api/b.go": 'package api\nimport "example.com/app/store/sub"\n' }, arch)).toEqual(["P1:api/b.go->store/sub/"]);
    expect(checkImport({ arch, files, baseline: [] }, "api/a.go", "example.com/app/store").allowed).toBe(true);
  });

  it("gives Go edges in path order, whatever the order of the files", () => {
    const files = { ...app, "api/b.go": "package api\n", "api/a.go": "package api\n", "store/s.go": 'package store\nimport "example.com/app/api"\n' };
    const edges = (f: Record<string, string>) => buildGraphFromFiles(f).edges.map((e) => e.to ?? e.pkg);
    const reversed = Object.fromEntries(Object.entries(files).reverse());
    expect(edges(files)).toEqual(["api/a.go", "api/api.go", "api/b.go"]);
    expect(edges(reversed)).toEqual(edges(files));
  });

  it("reads an import with a comment over lines after the keyword", () => {
    expect(scanGo('package p\nimport /*\n*/ "fmt"\n')).toEqual({ imports: [{ path: "fmt", line: 3 }], opaque: [] });
    expect(scanGo('package p\nimport (\n\t"a" /*\n*/ "b"\n)\n').unparsed).toBeUndefined();
    expect(paths('package p\nimport (\n\t"a" /*\n*/ "b"\n)\n')).toEqual(["a", "b"]);
  });

  it("lets check_import refuse a Go file whose imports cannot be resolved, never allow it as a package", () => {
    const files = { ...app, "store/s.go": "package store\n" };
    const ask = (f: Record<string, string>, from: string, target: string) => checkImport({ arch: small, files: f, baseline: [] }, from, target);
    const { "go.mod": _, ...noMod } = files;
    const none = ask(noMod, "store/s.go", "example.com/app/api");
    expect(none.allowed).toBe(false);
    expect(none.unparsed).toEqual([{ file: "store/s.go", reason: "has no go.mod above it, so its imports cannot be resolved" }]);
    expect(ask(files, "store/s.go", "example.com/app/nope").allowed).toBe(false);
    expect(ask(files, "store/s.go", "example.com/app/nope").unparsed[0].reason).toMatch(/names no folder with Go files/);
    expect(ask({ ...files, "go.work": 'use "./unclosed\n' }, "store/s.go", "github.com/x/y").unparsed[0].reason).toBe("is in a workspace whose go.work could not be read");
    expect(ask(files, "store/s.go", "github.com/x/y").allowed).toBe(true);
    // The context is worked out again when the file map changes in place.
    const live = { ...files };
    expect(ask(live, "store/s.go", "example.com/app/api").allowed).toBe(false);
    live["go.mod"] = "module example.com/other\n";
    expect(ask(live, "store/s.go", "example.com/app/api").allowed).toBe(true);
  });

  it("counts go.mod and go.work as config files, so those of the commit a change started from apply too", () => {
    expect(["go.mod", "svc/go.work", "store/node_modules/x/go.mod"].map(isConfigPath)).toEqual([true, true, true]);
    expect(isConfigPath("vendor/github.com/x/go.mod")).toBe(false);
    const base = { ...app, "store/s.go": "package store\n" };
    const renamed = { ...base, "go.mod": "module example.com/renamed\n", "store/s.go": 'package store\nimport "example.com/app/api"\n' };
    expect(fails(renamed)).toEqual([]);
    const g = buildGraphFromFiles(renamed, { configBefore: base });
    expect(failing(checkArchitecture(small, g)).map((v) => v.id)).toEqual(["L1:store/s.go->api/"]);
    const change = checkChange({ arch: small, files: base, baseline: [] }, [
      { path: "go.mod", content: "module example.com/renamed\n" },
      { path: "store/s.go", content: 'package store\nimport "example.com/app/api"\n' },
    ]);
    expect(change.ok).toBe(false);
    expect(change.introduced.map((v) => v.rule)).toEqual(["L1"]);
  });

  it("leaves out a Go file with no go.mod above it that no module covers, and makes a covered one unparsed", () => {
    const files = { "tools/gen.go": 'package main\nimport "fmt"\n', "api/a.go": "package api\n" };
    const g = buildGraphFromFiles(files, { modules: small.modules });
    expect(unparsedFiles(g).map((u) => u.file)).toEqual(["api/a.go"]);
    expect(g.notes).toEqual(["1 Go file(s) have no go.mod above them and are in no module, so their imports are not checked, such as tools/gen.go"]);
    expect(unparsedFiles(buildGraphFromFiles({ "tools/gen.go": files["tools/gen.go"] }, { modules: small.modules }))).toEqual([]);
    // Without the modules, as before: unparsed.
    expect(unparsedFiles(buildGraphFromFiles(files)).map((u) => u.file).sort()).toEqual(["api/a.go", "tools/gen.go"]);
    // check_change knows the modules.
    expect(checkChange({ arch: small, files: { "tools/gen.go": files["tools/gen.go"] }, baseline: [] }, [{ path: "tools/b.go", content: "package main\n" }]).ok).toBe(true);
    // One that an import leads to is unparsed: what it imports is not known.
    const reached = { "store/go.mod": "module example.com/store\nreplace example.com/x => ../stray\n", "store/s.go": 'package store\nimport "example.com/x"\n', "stray/x.go": "package x\n" };
    expect(reasons(reached, { modules: small.modules })).toEqual(["stray/x.go has no go.mod above it, so its imports cannot be resolved"]);
  });
});
