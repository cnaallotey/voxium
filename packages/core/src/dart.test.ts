import { describe, expect, it } from "vitest";
import { dartIndex, parsePubspec, resolveDart, scanDart } from "./dart.js";
import { buildGraphFromFiles, checkArchitecture, detectBuildOutput, failing, inferArchitecture, isConfigPath, isSourcePath, unparsedFiles, type Architecture } from "./index.js";
import { checkChange, checkImport } from "./tools.js";

describe("reading Dart", () => {
  it("reads every directive, each address of a conditional one, and never text in strings or comments", () => {
    const code = [
      "// import 'package:fake/line.dart';",
      "/* outer /* import 'package:fake/nested.dart'; */ still */",
      "/// Docs: import 'package:fake/doc.dart';",
      "@TestOn('vm')",
      "library shop.orders;",
      "",
      "import 'dart:io';",
      'import "package:shop/data/orders.dart" as orders show Order, Orders hide Draft;',
      "import '../ui/button.dart' deferred as button;",
      "import 'src/stub.dart'",
      "    if (dart.library.io) 'src/io.dart'",
      "    if (dart.library.js_interop == \"true\") 'src/web.dart';",
      "import 'package:shop/' 'joined.dart';",
      "export 'src/money.dart' show Money;",
      "part 'orders.g.dart';",
      "",
      "const a = \"import 'package:fake/string.dart';\";",
      "const b = '''",
      "import 'package:fake/triple.dart';",
      "''';",
      "const c = r'raw \\';",
      "final d = 'total ${items.map((i) => \"${i['name']}\").join(', ')} import';",
      "void import(String x) {}",
    ].join("\n");
    const s = scanDart(code);
    expect(s.unparsed).toBeUndefined();
    expect(s.library).toBe("shop.orders");
    expect(s.imports.map((i) => `${i.line} ${i.kind} ${i.uri}`)).toEqual([
      "7 import dart:io",
      "8 import package:shop/data/orders.dart",
      "9 import ../ui/button.dart",
      "10 import src/stub.dart",
      "10 import src/io.dart",
      "10 import src/web.dart",
      "13 import package:shop/joined.dart",
      "14 export src/money.dart",
      "15 part orders.g.dart",
    ]);
    expect(s.opaque).toEqual([]);
    expect(scanDart("part of 'orders.dart';\nclass A {}").imports).toEqual([{ uri: "orders.dart", kind: "part of", line: 1 }]);
    expect(scanDart("part of shop.orders;").imports).toEqual([{ uri: "shop.orders", kind: "part of library", line: 1 }]);
  });

  it("is an error, never a pass, for code it cannot read to its end", () => {
    expect(scanDart("/* /* nested */").unparsed).toMatch(/comment that never closes/);
    expect(scanDart("final a = 'open;\n").unparsed).toMatch(/string that never closes/);
    expect(scanDart("final a = '''open;\n").unparsed).toMatch(/string that never closes/);
    expect(scanDart("final a = '${b;\n").unparsed).toMatch(/string that never closes/);
    expect(scanDart("import '$name.dart';").unparsed).toMatch(/an import on line 1 that cannot be read/);
    expect(scanDart("import foo;").unparsed).toMatch(/an import on line 1/);
  });

  it("takes an isolate started from an address it cannot tell for an opaque import", () => {
    const code = "import 'dart:isolate';\nvoid f(Uri u) {\n  Isolate.spawnUri(u, [], null);\n  Isolate.spawnUri(Uri.parse('package:shop/worker.dart'), [], null);\n  Isolate.spawnUri(Uri.parse('worker.dart'), [], null);\n  final s = Isolate.spawnUri;\n}\n";
    const s = scanDart(code);
    expect(s.opaque).toEqual([{ line: 3, kind: "address" }, { line: 5, kind: "address" }, { line: 6, kind: "address" }]);
    expect(s.imports.map((i) => i.uri)).toEqual(["dart:isolate", "package:shop/worker.dart"]);
  });

  it("looks an address up once when very many packages have one name, and never passes one that no file has", () => {
    const files: Record<string, string> = { "app/pubspec.yaml": "name: app\n", "app/lib/a.dart": "import 'package:shop/b7.dart';\nimport 'package:shop/none.dart';\n" };
    for (let i = 0; i < 60; i++) Object.assign(files, { [`p${i}/pubspec.yaml`]: "name: shop\n", [`p${i}/lib/b${i}.dart`]: "" });
    const graph = buildGraphFromFiles(files);
    expect(graph.edges).toEqual([{ from: "app/lib/a.dart", to: "p7/lib/b7.dart", specifier: "package:shop/b7.dart", line: 1 }]);
    expect(graph.opaque).toEqual([{ file: "app/lib/a.dart", line: 2, kind: "require" }]);
  });

  it("stays linear on code made to be slow", () => {
    const many = [
      "'${".repeat(100_000),
      "/*".repeat(300_000),
      "import ".repeat(200_000),
      "@a(".repeat(200_000),
      "'''\\".repeat(200_000),
      `import 'a'${" if (x) 'b'".repeat(4000)};${"{".repeat(300_000)}`,
    ];
    const started = process.cpuUsage().user;
    for (const code of many) scanDart(code);
    expect((process.cpuUsage().user - started) / 1000).toBeLessThan(4000);
  });
});

describe("pubspec.yaml", () => {
  it("gives the name and the path dependencies, in both ways to write them", () => {
    const p = parsePubspec(
      "# name: fake\nname: shop_app # ours\nversion: 1.0.0\ndependencies:\n  flutter:\n    sdk: flutter\n  shop_core:\n    path: ../core\n  ui: { path: \"../ui\", version: 1 }\n  out:\n    path: ../../../x\ndev_dependencies:\n  fakes:\n    path: 'fakes'\nflutter:\n  assets:\n    path: ../no\n",
      "packages/app",
    );
    expect(p.name).toBe("shop_app");
    expect([...p.paths]).toEqual([["shop_core", "packages/core"], ["ui", "packages/ui"], ["fakes", "packages/app/fakes"]]);
  });

  it("is read along with the code", () => {
    expect([isSourcePath("lib/a.dart"), isConfigPath("pubspec.yaml"), isConfigPath("packages/a/pubspec.yaml"), isConfigPath("pubspec.lock")]).toEqual([true, true, true, false]);
  });

  it("finds a package by its own name, a path dependency, or its name anywhere in the tree", () => {
    const index = dartIndex(
      [
        { path: "app/pubspec.yaml", text: "name: app\ndependencies:\n  core:\n    path: ../libs/core\n" },
        { path: "libs/core/pubspec.yaml", text: "name: core\n" },
        { path: "old/core/pubspec.yaml", text: "name: core\n" },
      ],
      [],
    );
    const files = new Set(["app/lib/a b.dart", "libs/core/lib/core.dart", "old/core/lib/core.dart"]);
    const at = (file: string, uri: string) => resolveDart(index, files, (p) => files.has(p), file, { uri, kind: "import" });
    expect(at("app/lib/main.dart", "package:app/a%20b.dart")).toEqual({ files: ["app/lib/a b.dart"] });
    expect(at("app/lib/main.dart", "package:core/core.dart")).toEqual({ files: ["libs/core/lib/core.dart"] });
    expect(at("tool/x.dart", "package:core/core.dart")).toEqual({ files: ["libs/core/lib/core.dart", "old/core/lib/core.dart"] });
    expect(at("app/lib/main.dart", "package:http/http.dart")).toEqual({ files: [], pkg: "http" });
    expect(at("app/lib/main.dart", "dart:io")).toEqual({ files: [], pkg: "dart:io" });
    expect(at("app/lib/main.dart", "package:app/missing.dart")).toEqual({ files: [], unresolved: true });
    // Code that is generated is often not committed.
    expect(at("app/lib/main.dart", "main.g.dart")).toEqual({ files: [] });
    expect(at("app/lib/main.dart", "../../../../x.dart")).toEqual({ files: [], unresolved: true });
  });
});

const arch: Architecture = {
  version: 1,
  modules: { ui: { paths: ["lib/ui/**"] }, domain: { paths: ["lib/domain/**"] }, data: { paths: ["lib/data/**"] } },
  layers: ["ui", "domain", "data"],
  rules: [
    { id: "L1", type: "layers", severity: "block", description: "Down.", rationale: "r" },
    { id: "C1", type: "no_cycles", severity: "block", description: "No cycles.", rationale: "r" },
    { id: "X1", type: "deny_external", module: "*", except: ["data"], packages: ["dio", "dart:io"], severity: "block", description: "HTTP in data.", rationale: "r" },
    { id: "O1", type: "no_opaque_imports", severity: "block", description: "No dynamic code.", rationale: "r" },
  ],
  exceptions: [],
};
const project = (over: Record<string, string> = {}) => ({
  "pubspec.yaml": "name: shop\n",
  "lib/main.dart": "import 'ui/cart_page.dart';\nvoid main() {}\n",
  "lib/ui/cart_page.dart": "import 'package:shop/domain/cart.dart';\nclass CartPage {}\n",
  "lib/domain/cart.dart": "import '../data/orders.dart';\npart 'cart.g.dart';\nclass Cart {}\n",
  "lib/data/orders.dart": "import 'package:dio/dio.dart';\nclass Orders {}\n",
  ...over,
});
const ids = (files: Record<string, string>, a = arch) => failing(checkArchitecture(a, buildGraphFromFiles(files))).map((v) => v.id).sort();

describe("Dart checked by the rules", () => {
  it("passes imports that point down, and fails an upward one, an export, a denied package and an isolate", () => {
    expect(ids(project())).toEqual([]);
    expect(buildGraphFromFiles(project()).unresolved).toBe(0);
    expect(ids(project({ "lib/data/up.dart": "import 'package:shop/ui/cart_page.dart';\n" })).filter((id) => id.startsWith("L1"))).toEqual(["L1:lib/data/up.dart->lib/ui/cart_page.dart"]);
    expect(ids(project({ "lib/data/up.dart": "export '../ui/cart_page.dart';\n" })).filter((id) => id.startsWith("L1"))).toEqual(["L1:lib/data/up.dart->lib/ui/cart_page.dart"]);
    expect(ids(project({ "lib/ui/raw.dart": "import 'a.dart' if (dart.library.io) 'dart:io';\nimport 'package:dio/dio.dart';\n" }))).toEqual(["X1:lib/ui/raw.dart->dart:io", "X1:lib/ui/raw.dart->dio"]);
    expect(ids(project({ "lib/ui/run.dart": "void f(u) => Isolate.spawnUri(u, [], null);\n" })).some((id) => id.startsWith("O1:"))).toBe(true);
  });

  it("finds a cycle, and one that a part of a library in another module makes", () => {
    expect(ids(project({ "lib/data/back.dart": "import '../domain/cart.dart';\n" })).some((id) => id.startsWith("C1:"))).toBe(true);
    const parts = project({ "lib/ui/page.dart": "library shop.page;\npart '../data/piece.dart';\n", "lib/data/piece.dart": "part of shop.page;\n" });
    expect(ids(parts)).toContain("L1:lib/data/piece.dart->lib/ui/page.dart");
  });

  it("follows the packages of a monorepo, and needs a name it can read", () => {
    const repo = {
      "pubspec.yaml": "name: _\nworkspace:\n  - packages/app\n  - packages/core\n",
      "packages/app/pubspec.yaml": "name: app\nresolution: workspace\ndependencies:\n  core: any\n",
      "packages/app/lib/app.dart": "import 'package:core/core.dart';\n",
      "packages/core/pubspec.yaml": "name: core\nresolution: workspace\n",
      "packages/core/lib/core.dart": "export 'src/a.dart';\n",
      "packages/core/lib/src/a.dart": "class A {}\n",
    };
    const g = buildGraphFromFiles(repo);
    expect(g.edges.map((e) => `${e.from}->${e.to}`)).toContain("packages/app/lib/app.dart->packages/core/lib/core.dart");
    expect(inferArchitecture(g).architecture.layers).toEqual(["app", "core"]);
    const broken = buildGraphFromFiles({ ...repo, "packages/core/pubspec.yaml": "name: >-\n  core\n" });
    expect(unparsedFiles(broken).map((u) => u.file)).toEqual(["packages/core/lib/core.dart", "packages/core/lib/src/a.dart"]);
    expect(broken.unparsed[0].reason).toBe("is below packages/core/pubspec.yaml, whose name cannot be read");
  });

  it("still sees what a name stood for before the change edited pubspec.yaml", () => {
    const before = project();
    const after = project({ "pubspec.yaml": "name: other\n", "lib/data/up.dart": "import 'package:shop/ui/cart_page.dart';\n" });
    const g = buildGraphFromFiles(after, { configBefore: before });
    expect(failing(checkArchitecture(arch, g)).map((v) => v.id)).toContain("L1:lib/data/up.dart->lib/ui/cart_page.dart");
  });

  it("makes a file it cannot read an error, and counts an import of nothing as unresolved", () => {
    expect(unparsedFiles(buildGraphFromFiles(project({ "lib/ui/bad.dart": "/* open" }))).map((u) => u.file)).toEqual(["lib/ui/bad.dart"]);
    expect(buildGraphFromFiles(project({ "lib/ui/x.dart": "import 'gone.dart';\n" })).unresolved).toBe(1);
  });

  it("proposes the folders of lib as modules, and generated files as ignored", () => {
    const files = project({ "lib/domain/cart.g.dart": "part of 'cart.dart';\n", "ios/Runner/AppDelegate.swift": "import Flutter\n" });
    const inferred = inferArchitecture(buildGraphFromFiles(files));
    expect(inferred.architecture.layers).toEqual(["ui", "domain", "data"]);
    expect(inferred.architecture.ignore).toEqual(["**/*.g.dart"]);
    expect(detectBuildOutput(["lib/a.freezed.dart", "lib/b.dart", "lib/c.freezed.dart"])).toEqual(["**/*.freezed.dart"]);
    expect(inferArchitecture(buildGraphFromFiles({ "pubspec.yaml": "name: a\n", "lib/a.dart": "export 'src/x/x.dart';\n", "lib/src/x/x.dart": "import '../y/y.dart';\n", "lib/src/y/y.dart": "" })).architecture.layers).toEqual(["x", "y"]);
  });

  it("answers check_import and check_change", () => {
    const ctx = { arch, files: project(), baseline: [] } as never;
    expect(checkImport(ctx, "lib/data/orders.dart", "package:shop/ui/cart_page.dart")).toMatchObject({ allowed: false, toModule: "ui" });
    expect(checkImport(ctx, "lib/ui/cart_page.dart", "../data/orders.dart")).toMatchObject({ allowed: true, toModule: "data" });
    expect(checkImport(ctx, "lib/ui/cart_page.dart", "package:dio/dio.dart")).toMatchObject({ allowed: false });
    expect(checkImport(ctx, "lib/data/orders.dart", "lib/ui/cart_page.dart")).toMatchObject({ allowed: false, toModule: "ui" });
    expect(checkChange(ctx, [{ path: "lib/data/orders.dart", content: "import '../ui/cart_page.dart';\n" }])).toMatchObject({ ok: false });
  });
});
