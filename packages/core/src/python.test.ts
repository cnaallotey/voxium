import { describe, expect, it } from "vitest";
import { buildGraphFromFiles, checkArchitecture, failing, inferArchitecture, unparsedFiles, type Architecture } from "./index.js";
import { scanPython } from "./python.js";

const mods = (code: string) => scanPython(code).imports.map((i) => `${".".repeat(i.level)}${i.module}${i.names.length ? `:${i.names.join(",")}` : ""}`);

describe("reading Python imports", () => {
  it("finds every form of import, on the line it starts", () => {
    const code = [
      "import os, sys as system",
      "import app.services.billing as billing",
      "from . import models",
      "from ..data.repo import (",
      "    Repo,",
      "    Other as O,",
      ")",
      "from x import *",
      "if TYPE_CHECKING: import typing_extensions",
      "x = 1; import json",
      "def f():",
      "    from app.ui import page",
      "    return page",
    ].join("\n");
    expect(mods(code)).toEqual(["os", "sys", "app.services.billing", ".:models", "..data.repo:Repo,Other", "x", "typing_extensions", "json", "app.ui:page"]);
    expect(scanPython(code).imports.find((i) => i.module === "data.repo")!.line).toBe(4);
  });

  it("never takes a string, a comment or an f-string for an import", () => {
    const code = [
      '"""',
      "import hidden_in_docstring",
      '"""',
      "# import in_comment",
      "s = 'from a import b'",
      'r = rb"\\"import c"',
      "f = f\"{x['import d']} {'}'} {{import e}}\"",
      'g = f"""{"\\n".join(y)}',
      'import still_in_string"""',
      "raise E from err",
      "y = yield from gen()",
      "import real",
    ].join("\n");
    expect(mods(code)).toEqual(["real"]);
    expect(scanPython(code).unparsed).toBeUndefined();
  });

  it("reads lines joined with a backslash, Windows and old Mac line ends, and names in other letters as Python does", () => {
    expect(mods("from app \\\n  import ui\r\nimport a\rimport b")).toEqual(["app:ui", "a", "b"]);
    // Python reads names in NFKC: these are `import services`.
    expect(mods("ｉｍｐｏｒｔ ｓｅｒｖｉｃｅｓ")).toEqual(["services"]);
  });

  it("is an error, never a pass, for code it cannot read to its end", () => {
    for (const bad of ["s = 'open", 'x = """never closed', "f(1, 2", "import", "from . import", "from x import (a, b", "from x", "import a b", "x = 1 \\ y", "f = f'{x'", ")"]) {
      expect(scanPython(bad).unparsed, bad).toBeTruthy();
    }
    expect(scanPython("x".repeat(1_200_000)).unparsed).toBe("is too large to be read");
  });

  it("marks imports by a name worked out at run time as opaque", () => {
    const code = ["import importlib", "m = importlib.import_module(name)", "n = __import__(x)", "runpy.run_path(p)", "self.run_path(p)", "loader.load_module()"].join("\n");
    expect(scanPython(code).opaque.map((o) => o.line)).toEqual([2, 3, 4, 6]);
  });
});

describe("the ways around reading Python imports", () => {
  const opaqueLines = (code: string) => scanPython(code).opaque.map((o) => o.line);
  it("marks an aliased loader, code run from a string and a changed sys.path as opaque", () => {
    expect(opaqueLines("from importlib import import_module as im\nm = im(name)")).toEqual([1]);
    expect(opaqueLines("loader = __import__\nexec('import app.api')\nx = eval(s)\nc = compile(src, 'f', 'exec')")).toEqual([1, 2, 3, 4]);
    expect(opaqueLines("import sys\nsys.path.insert(0, 'app/api')\nsys.path += ['x']\nsys.path[0:0] = ['y']\nprint(sys.path)")).toEqual([2, 3, 4]);
    expect(opaqueLines("re.compile(p)\nself.eval(x)\ndef exec(self): pass\nobj.exec(q)")).toEqual([]);
  });

  it("refuses a file that declares an encoding which could spell an import in other bytes", () => {
    expect(scanPython("# -*- coding: utf-7 -*-\n+AGk-mport app.api\n").unparsed).toMatch(/encoding utf-7/);
    for (const ok of ["# coding: utf-8", "# -*- coding: latin-1 -*-", "#!/usr/bin/env python\n# vim: set fileencoding=utf8 :"]) expect(scanPython(`${ok}\nimport a\n`).unparsed, ok).toBeUndefined();
    // Only the first two lines declare one, as in Python.
    expect(scanPython("import a\n\n# coding: utf-7\n").unparsed).toBeUndefined();
  });

  it("does not drop imports past a limit, and does not overflow on nested f-strings", () => {
    expect(scanPython(`${"import os\n".repeat(5000)}from app.api import x\n`).unparsed).toBe("has too many imports to be read");
    expect(scanPython(`x = ${'f"{'.repeat(300)}1${'}"'.repeat(300)}`).unparsed).toBe("is nested too deeply");
    expect(scanPython(`x = ${'f"{'.repeat(50)}1${'}"'.repeat(50)}\nimport real`).imports.map((i) => i.module)).toEqual(["real"]);
  });
});

const arch: Architecture = {
  version: 1,
  modules: { api: { paths: ["app/api/**"] }, services: { paths: ["app/services/**"] }, data: { paths: ["app/data/**"] } },
  layers: ["api", "services", "data"],
  rules: [
    { id: "L1", type: "layers", severity: "block", description: "Layers point down.", rationale: "r" },
    { id: "C1", type: "no_cycles", severity: "block", description: "No cycles.", rationale: "r" },
    { id: "X1", type: "deny_external", module: "data", packages: ["requests"], severity: "block", description: "No HTTP in data.", rationale: "r" },
    { id: "O1", type: "no_opaque_imports", severity: "block", description: "No dynamic imports.", rationale: "r" },
  ],
  exceptions: [],
};
const project = (over: Record<string, string> = {}) => ({
  "app/__init__.py": "",
  "app/api/__init__.py": "",
  "app/api/routes.py": "from app.services import billing\nfrom ..services.users import find\n",
  "app/services/__init__.py": "",
  "app/services/billing.py": "from app.data import repo\nimport os\n",
  "app/services/users.py": "from . import billing\n",
  "app/data/__init__.py": "",
  "app/data/repo.py": "import sqlite3\n",
  ...over,
});
const ids = (files: Record<string, string>) => failing(checkArchitecture(arch, buildGraphFromFiles(files))).map((v) => v.id).sort();

describe("checking Python code", () => {
  it("passes code whose imports point down, and resolves absolute, relative and submodule imports", () => {
    const g = buildGraphFromFiles(project());
    const internal = g.edges.filter((e) => "to" in e && e.to).map((e) => `${e.from}->${(e as { to: string }).to}`);
    expect(internal).toEqual(
      expect.arrayContaining(["app/api/routes.py->app/services/__init__.py", "app/api/routes.py->app/services/billing.py", "app/api/routes.py->app/services/users.py", "app/services/billing.py->app/data/repo.py", "app/services/users.py->app/services/billing.py"]),
    );
    expect(g.unresolved).toBe(0);
    expect(ids(project())).toEqual([]);
  });

  it("fails an upward import, a cycle, a denied package and a dynamic import", () => {
    const files = project({
      "app/data/repo.py": "import sqlite3\nimport requests\nfrom app.api.routes import x\n",
      "app/services/loader.py": "import importlib\nmod = importlib.import_module(name)\n",
    });
    const found = ids(files);
    expect(found.some((i) => i.startsWith("L1:app/data/repo.py->app/api/routes.py"))).toBe(true);
    expect(found.some((i) => i.startsWith("C1:"))).toBe(true);
    expect(found.some((i) => i.startsWith("X1:"))).toBe(true);
    expect(found.some((i) => i.startsWith("O1:app/services/loader.py"))).toBe(true);
  });

  it("finds code under src/ and namespace packages without __init__.py", () => {
    const files = { "src/app/api/routes.py": "from app.data.repo import q\n", "src/app/data/repo.py": "" };
    const a = { ...arch, modules: { api: { paths: ["src/app/api/**"] }, services: { paths: ["src/app/services/**"] }, data: { paths: ["src/app/data/**"] } } };
    const g = buildGraphFromFiles(files);
    expect(g.edges).toContainEqual(expect.objectContaining({ from: "src/app/api/routes.py", to: "src/app/data/repo.py" }));
    expect(failing(checkArchitecture({ ...a, layers: ["data", "services", "api"] }, g)).map((v) => v.ruleId)).toContain("L1");
  });

  it("counts an import into the tree that leads nowhere as unresolved, and an unknown top level name as a package", () => {
    const g = buildGraphFromFiles(project({ "app/api/x.py": "from app.services import missing_mod\nimport app.nothing\nfrom .... import y\nimport numpy\n" }));
    expect(g.unresolved).toBe(2);
    expect(g.edges).toContainEqual(expect.objectContaining({ from: "app/api/x.py", pkg: "numpy" }));
  });

  it("sees a module next to a file, as a script finds it, so it cannot hide an upward import", () => {
    const g = buildGraphFromFiles(project({ "app/data/run.py": "import helper\n", "app/data/helper.py": "from app.api.routes import x\n" }));
    expect(g.edges).toContainEqual(expect.objectContaining({ from: "app/data/run.py", to: "app/data/helper.py" }));
  });

  it("follows a link in Python to the file it leads to, and refuses one it cannot name", async () => {
    const { expandSymlinks } = await import("./graph.js");
    const files = expandSymlinks(project({ "app/api/handlers.py": "def h(): pass\n", "my-dir/x.py": "", "web/x.ts": "" }), { "app/data/shortcut.py": "app/api/handlers.py", "app/data/bad.py": "my-dir/x.py", "app/data/js.py": "web/x.ts" });
    expect(files["app/data/shortcut.py"]).toBe("import app.api.handlers\n");
    const g = buildGraphFromFiles(files);
    expect(failing(checkArchitecture(arch, g)).map((v) => v.id)).toContain("L1:app/data/shortcut.py->app/api/handlers.py");
    expect(unparsedFiles(g).map((u) => u.file).sort()).toEqual(["app/data/bad.py", "app/data/js.py"]);
  });

  it("makes a Python file that cannot be read an error of the check", () => {
    const graph = buildGraphFromFiles(project({ "app/api/broken.py": "import app.data.repo\ns = 'never closed\n" }));
    expect(unparsedFiles(graph)).toEqual([{ file: "app/api/broken.py", reason: "has a string that is not closed" }]);
    // What it imported before the error counts for nothing, as for any file that cannot be read.
    expect(graph.edges.filter((e) => e.from === "app/api/broken.py")).toEqual([]);
  });

  it("proposes modules for a Python project at setup", () => {
    const inferred = inferArchitecture(buildGraphFromFiles(project()));
    expect(inferred.architecture.layers).toEqual(["api", "services", "data"]);
    expect(inferred.architecture.modules.data.paths).toEqual(["app/data/**"]);
    const nested = Object.fromEntries(Object.entries(project()).map(([f, c]) => [`src/${f}`, c]));
    expect(inferArchitecture(buildGraphFromFiles(nested)).architecture.modules.api.paths).toEqual(["src/app/api/**"]);
  });
});

describe("the MCP tools on Python code", () => {
  it("judge a dotted module name as the file it loads, and an outside name as a package", async () => {
    const { checkImport } = await import("./tools.js");
    const ctx = { arch, files: project(), baseline: [] };
    expect(checkImport(ctx, "app/api/routes.py", "app.services.billing").allowed).toBe(true);
    expect(checkImport(ctx, "app/data/repo.py", "app.api.routes").allowed).toBe(false);
    expect(checkImport(ctx, "app/services/users.py", "..api.routes").allowed).toBe(false);
    expect(checkImport(ctx, "app/data/repo.py", "requests.adapters").allowed).toBe(false);
    expect(checkImport(ctx, "app/data/repo.py", "sqlite3").allowed).toBe(true);
  });
});

describe("Python code that tries to hide an import", () => {
  const opaqueLines = (code: string) => scanPython(code).opaque.map((o) => o.line);

  it("reads a format spec as text, so a quote in it cannot swallow the import after it", () => {
    // In Python the f-string ends at its own quote: `'` is the fill character, and `import evil` runs.
    expect(mods(`s = f"{x:'>10}"; import evil; t = '}"' # '`)).toEqual(["evil"]);
    expect(mods(`s = f"{x:>{w}.{p}f}"\nimport a`)).toEqual(["a"]);
    expect(mods(`s = f"{x!r:^10}{y=}{z[1:2]}{ {1: 2}[1] }{(lambda: 1)()}"\nimport a`)).toEqual(["a"]);
    expect(mods(`s = f"{x:%Y-%m-%d}"; import a`)).toEqual(["a"]);
    // Its own quote in a format spec is not code Voxium can be sure of.
    expect(scanPython(`s = f"{f'{x:'>3}'}"`).unparsed).toBeDefined();
  });

  it("marks a loader called inside an f-string's field as opaque, which no statement shows", () => {
    expect(opaqueLines(`s = f"{__import__('evil')}"`)).toEqual([1]);
    expect(opaqueLines(`x = 1\ns = f"{exec('import evil')}"`)).toEqual([2]);
    expect(opaqueLines(`s = f"{x:{importlib.import_module(n)}}"`)).toEqual([1]);
    expect(opaqueLines(`s = f"{sys.path.insert(0, d)}"`)).toEqual([1]);
    expect(opaqueLines(`s = f"{path}{os.path.join(a, b)}{evaluate(x)}"`)).toEqual([]);
  });

  it("does not let a backslash hide a field, and skips the named escape of a string that is not raw", () => {
    expect(opaqueLines(`s = rf"\\{__import__('evil')}"`)).toEqual([1]);
    expect(opaqueLines(`s = f"\\{__import__('evil')}"`)).toEqual([1]);
    expect(mods(`s = f"\\N{EM DASH}{y}"\nimport a`)).toEqual(["a"]);
    expect(opaqueLines(`s = rf"\\N{__import__('evil')}"`)).toEqual([1]);
  });
});

describe("a Python project in a sub folder", () => {
  const sub = (over: Record<string, string> = {}) =>
    Object.fromEntries(Object.entries(project(over)).map(([p, c]) => [`backend/${p}`, c])) as Record<string, string>;
  const subArch: Architecture = {
    ...arch,
    modules: Object.fromEntries(Object.entries(arch.modules).map(([m, d]) => [m, { paths: d.paths.map((p) => `backend/${p}`) }])),
  };

  it("imports its own code by the names Python finds from its folder, so its rules hold", () => {
    const g = buildGraphFromFiles(sub({ "app/data/shortcut.py": "from app.api import routes\n" }));
    expect(g.edges.filter((e) => "pkg" in e && e.pkg === "app")).toEqual([]);
    expect(failing(checkArchitecture(subArch, g)).map((v) => v.id)).toContain("L1:backend/app/data/shortcut.py->backend/app/api/routes.py");
  });

  it("still takes a name found nowhere in the tree for a package from outside", () => {
    const g = buildGraphFromFiles(sub({ "app/data/repo.py": "import requests\n" }));
    expect(failing(checkArchitecture(subArch, g)).map((v) => v.ruleId)).toContain("X1");
  });
});
