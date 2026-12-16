import { describe, expect, it } from "vitest";
import { buildGraphFromFiles, checkArchitecture, failing, inferArchitecture, isConfigPath, isSourcePath, unparsedFiles, type Architecture } from "./index.js";
import { scanSwift } from "./swift.js";
import { checkImport } from "./tools.js";

const names = (code: string) => scanSwift(code).names.map((n) => n.name);

describe("reading Swift", () => {
  it("reads every form of import, and never text in strings, comments or regexes", () => {
    const code = [
      "// import FakeLine",
      "/* outer /* import FakeNested */ import FakeOuter */",
      "import Foundation",
      "@testable import ShopCore",
      "@_exported import Kit; import Second",
      "import struct ShopData.Order",
      "import func ShopData.total",
      "import UIKit.UIView",
      "public import Logging",
      "@_spi(Internal) @preconcurrency internal import Billing",
      "#if canImport(FakeCheck)",
      "import Combine",
      "#endif",
      "import `class`",
      'let a = "import FakeString"',
      'let b = """',
      "import FakeTriple",
      '""" + #"raw " import FakeRaw \\(no)"# + #"""',
      'import FakeRawTriple "',
      '"""#',
      'let c = "\\(items.map { "\\($0)" }.joined(separator: ", ")) import FakeInterpolated"',
      'let d = try! /"[^"]*" import FakeRegex/.firstMatch(in: a)',
      "let e = #/",
      '  " import FakeLongRegex',
      "/#",
      "func load(import name: String) { self.import(name) }",
      "let half = total / 2 // import FakeAfterDivision",
    ].join("\n");
    const s = scanSwift(code);
    expect(s.unparsed).toBeUndefined();
    expect(s.imports.map((i) => `${i.line} ${i.module}${i.symbol ? ` ${i.symbol}` : ""}`)).toEqual([
      "3 Foundation", "4 ShopCore", "5 Kit", "5 Second", "6 ShopData Order", "7 ShopData total", "8 UIKit", "9 Logging", "10 Billing", "12 Combine", "14 class",
    ]);
  });

  it("keeps what a file declares outside any type, and what it nests, extends and names only for itself", () => {
    const s = scanSwift(
      [
        "public final class Cart<Item: Sendable>: Store {",
        "  struct Row { let order: Order }",
        "  class func make() -> Cart { Cart() }",
        "}",
        "extension Receipt { enum Kind { case big } }",
        "private struct Secret {}",
        "protocol Store { associatedtype Entry }",
        "typealias Rows = [Core.Row]",
        "func total<Key>(of key: Key) -> Money { .zero }",
        "let shared = Cart()",
      ].join("\n"),
    );
    expect(s.declares).toEqual(["Cart", "Store", "Rows", "total", "shared"]);
    expect(s.nested).toEqual(["Cart.Row", "Receipt.Kind"]);
    expect(s.opens).toEqual(["Cart", "Row", "Receipt", "Kind", "Secret", "Store", "Rows"]);
    expect(s.locals.sort()).toEqual(["Entry", "Item", "Key", "Kind", "Row", "Secret"]);
    expect(s.names.map((n) => n.name)).toEqual(["Sendable", "Store", "Order", "Cart", "Receipt", "Core", "Core.Row", "Key", "Money"]);
    expect(names('print("\\(Order.total) Fake")')).toEqual(["Order"]);
  });

  it("is an error, never a pass, for code it cannot read to its end", () => {
    expect(scanSwift("/* /* nested */").unparsed).toMatch(/comment that never closes/);
    expect(scanSwift('let a = "open\n').unparsed).toMatch(/string that never closes/);
    expect(scanSwift('let a = """\nopen').unparsed).toMatch(/string that never closes/);
    expect(scanSwift('let a = #"open"').unparsed).toMatch(/string that never closes/);
    expect(scanSwift("import 3").unparsed).toMatch(/an import on line 1 that cannot be read/);
  });

  it("takes a class looked up by a name that is not written out for an opaque import", () => {
    const s = scanSwift('let a = NSClassFromString(name)\nlet b: AnyClass? = NSClassFromString("Shop.Cart")\nlet c = NSClassFromString("Shop.\\(name)")\n');
    expect(s.opaque).toEqual([{ line: 1, kind: "reflect" }, { line: 3, kind: "reflect" }]);
    expect(s.names.map((n) => n.name)).toContain("Shop.Cart");
  });

  it("reads the targets of a Package.swift that are written out, and says where some are not", () => {
    const { manifest } = scanSwift(
      [
        "// swift-tools-version: 5.9",
        "import PackageDescription",
        'let core = "Core"',
        "let package = Package(",
        '  name: "Shop",',
        '  products: [.library(name: "Shop", targets: ["Core"]), .plugin(name: "Lint", targets: ["Lint"])],',
        '  dependencies: [.package(url: "https://x.test/y.git", from: "1.0.0")],',
        "  targets: [",
        '    .target(name: core, dependencies: [.target(name: "Nested"), .product(name: "Log", package: "y")], exclude: ["Info.plist", "Old"]),',
        '    .executableTarget(name: "shop-cli", dependencies: ["Core"], path: "Tools/cli", sources: ["main.swift", "Commands"]),',
        '    .testTarget(name: "CoreTests", dependencies: [.byName(name: "Core")]),',
        '    .plugin(name: "Lint", capability: .buildTool(), plugins: [.plugin(name: "Other", package: "y")]),',
        '    .target(name: "Feature" + suffix),',
        '    .target(name: "Odd", path: base),',
        "  ]",
        ")",
      ].join("\n"),
      "Package.swift",
    );
    expect(manifest).toEqual({
      targets: [
        { name: "Core", kind: "target", exclude: ["Info.plist", "Old"] },
        { name: "shop-cli", kind: "target", path: "Tools/cli", sources: ["main.swift", "Commands"] },
        { name: "CoreTests", kind: "test" },
        { name: "Lint", kind: "plugin" },
        { name: "Odd", kind: "target", path: undefined },
      ],
      unread: [13, 14],
    });
    expect([isSourcePath("a/B.swift"), isConfigPath("Package.swift"), isConfigPath("x/Package@swift-5.9.swift"), isConfigPath("MyPackage.swift")]).toEqual([true, true, true, false]);
  });

  it("stays linear on code made to be slow", () => {
    const many = [
      '"\\('.repeat(50_000),
      "/*".repeat(150_000),
      "(/a".repeat(100_000),
      "#".repeat(150_000),
      '#"'.repeat(100_000),
      `${"#".repeat(50_000)}"${"\\".repeat(25_000)}`,
      "func f<".repeat(50_000),
      "struct A<T{".repeat(50_000),
      `let a = [${".target(name: a, path: [".repeat(25_000)}`,
    ];
    const started = process.cpuUsage().user;
    for (const code of many) scanSwift(code, "Package.swift");
    expect((process.cpuUsage().user - started) / 1000).toBeLessThan(4000);
  });
});

const arch: Architecture = {
  version: 1,
  modules: { app: { paths: ["Sources/App/**"] }, billing: { paths: ["Sources/Billing/**"] }, core: { paths: ["Sources/Core/**"] } },
  layers: ["app", "billing", "core"],
  rules: [
    { id: "L1", type: "layers", severity: "block", description: "Down.", rationale: "r" },
    { id: "C1", type: "no_cycles", severity: "block", description: "No cycles.", rationale: "r" },
    { id: "X1", type: "deny_external", module: "*", except: ["core"], packages: ["GRDB"], severity: "block", description: "Database in core.", rationale: "r" },
    { id: "O1", type: "no_opaque_imports", severity: "block", description: "No lookups.", rationale: "r" },
  ],
  exceptions: [],
};
const manifest = (targets: string) => `// swift-tools-version: 5.9\nimport PackageDescription\nlet package = Package(name: "Shop", targets: [${targets}])\n`;
const THREE = '.executableTarget(name: "App", dependencies: ["Billing"]), .target(name: "Billing", dependencies: ["Core"]), .target(name: "Core"), .testTarget(name: "CoreTests", dependencies: ["Core"])';
const project = (over: Record<string, string> = {}): Record<string, string> => ({
  "Package.swift": manifest(THREE),
  "Sources/App/main.swift": "import Billing\nCheckout().pay()\n",
  "Sources/Billing/Checkout.swift": "import Core\npublic struct Checkout { let order: Order }\n",
  "Sources/Core/Order.swift": "import Foundation\nimport GRDB\npublic struct Order {}\n",
  "Sources/Core/Money.swift": "public struct Money {}\n",
  "Tests/CoreTests/OrderTests.swift": "import XCTest\n@testable import Core\nfinal class OrderTests: XCTestCase {}\n",
  ...over,
});
const ids = (files: Record<string, string>, a = arch) => failing(checkArchitecture(a, buildGraphFromFiles(files))).map((v) => v.id).sort();
const links = (files: Record<string, string>, from: string) =>
  buildGraphFromFiles(files).edges.filter((e) => e.from === from).map((e) => e.to ?? `pkg ${e.pkg}`).sort();

describe("Swift checked by the rules", () => {
  it("resolves an import to the target's files, judged once by its folder", () => {
    expect(ids(project())).toEqual([]);
    expect(links(project(), "Sources/Billing/Checkout.swift")).toEqual(["Sources/Core/Money.swift", "Sources/Core/Order.swift"]);
    expect(links(project(), "Tests/CoreTests/OrderTests.swift")).toEqual(["Sources/Core/Money.swift", "Sources/Core/Order.swift", "pkg XCTest"]);
    expect(ids(project({ "Sources/Core/Up.swift": "import App\nimport Billing\n" })).filter((id) => id.startsWith("L1"))).toEqual(["L1:Sources/Core/Up.swift->Sources/App/", "L1:Sources/Core/Up.swift->Sources/Billing/"]);
    expect(ids(project({ "Sources/Core/Up.swift": "import struct Billing.Checkout\n" }))).toContain("L1:Sources/Core/Up.swift->Sources/Billing/Checkout.swift");
    expect(ids(project({ "Sources/Core/Up.swift": "import Billing\n" })).some((id) => id.startsWith("C1:"))).toBe(true);
    expect(ids(project({ "Sources/App/Db.swift": "import GRDB\n" }))).toEqual(["X1:Sources/App/Db.swift->GRDB"]);
    expect(ids(project({ "Sources/App/Find.swift": "let c = NSClassFromString(x)\n" })).some((id) => id.startsWith("O1:"))).toBe(true);
  });

  it("takes a type of the same target that a file names for an import of the file that declares it", () => {
    const one: Architecture = { ...arch, modules: { ui: { paths: ["Sources/App/UI/**"] }, data: { paths: ["Sources/App/Data/**"] } }, layers: ["ui", "data"], rules: arch.rules.slice(0, 2) };
    const app = (over: Record<string, string> = {}) => ({
      "Package.swift": manifest('.executableTarget(name: "App")'),
      "Sources/App/UI/CartView.swift": "struct CartView { let store: CartStore; struct Row {} }\n",
      "Sources/App/Data/CartStore.swift": "final class CartStore { struct Entry {} }\n",
      ...over,
    });
    expect(ids(app(), one)).toEqual([]);
    expect(inferArchitecture(buildGraphFromFiles(app())).architecture.layers).toEqual(["ui", "data"]);
    const up = (code: string) => ids(app({ "Sources/App/Data/Up.swift": code }), one).filter((id) => id.startsWith("L1"));
    expect(up("func show() { _ = CartView(store: CartStore()) }\n")).toEqual(["L1:Sources/App/Data/Up.swift->Sources/App/UI/CartView.swift"]);
    expect(up("let v: App.CartView? = nil\n")).toEqual(["L1:Sources/App/Data/Up.swift->Sources/App/UI/CartView.swift"]);
    // Names that stand for something else there: a generic parameter, an own type, a member, a type nested in one it extends.
    expect(up("func f<CartView>(_ v: CartView) {}\n")).toEqual([]);
    expect(up("private enum CartView {}\nlet v: CartView? = nil\n")).toEqual([]);
    expect(up("let v = Other.CartView.self\nlet s = \"CartView\"\n")).toEqual([]);
    const nested = { "Sources/App/Data/Box.swift": "enum Box { struct CartView {} }\n" };
    expect(ids(app({ ...nested, "Sources/App/Data/Up.swift": "extension Box { func f(_ v: CartView) {} }\n" }), one)).toEqual([]);
    // Private to its file, so no other file's.
    expect(ids(app({ "Sources/App/UI/P.swift": "fileprivate final class Hidden {}\n", "Sources/App/Data/Up.swift": "let h: Hidden? = nil\n" }), one)).toEqual([]);
  });

  it("finds targets by path, sources and exclude, across the packages of a monorepo and from an app without one", () => {
    const repo = {
      "App/AppDelegate.swift": "import UIKit\nimport Core\nlet x: Later? = nil\n",
      "App/Later.swift": "struct Later {}\n",
      "Packages/Core/Package.swift": manifest('.target(name: "Core", path: "Code", exclude: ["Old"]), .target(name: "core-extras", path: "Extras", sources: ["One.swift"]), .systemLibrary(name: "CSQLite")'),
      "Packages/Core/Code/Order.swift": "import core_extras\nimport CSQLite\n",
      "Packages/Core/Code/Old/Gone.swift": "import Nothing\n",
      "Packages/Core/Extras/One.swift": "",
      "Packages/Core/Extras/Two.swift": "",
    };
    expect(links(repo, "App/AppDelegate.swift")).toEqual(["Packages/Core/Code/Order.swift", "pkg UIKit"]);
    expect(links(repo, "Packages/Core/Code/Order.swift")).toEqual(["Packages/Core/Extras/One.swift", "pkg CSQLite"]);
    // Files of no package see each other in ways that are not known, which is said.
    expect(buildGraphFromFiles(repo).notes?.join()).toMatch(/4 Swift file\(s\) are in no target of a Package.swift, as in an Xcode project/);
  });

  it("goes by folders where a target's name is worked out in code, and says so", () => {
    const computed = project({
      "Package.swift": manifest('.target(name: prefix + "App"), .target(name: prefix + "Core"), .target(name: prefix + "Billing")'),
      "Modules/Deep/Home/Home.swift": "",
      "Sources/Core/Up.swift": "import Billing\nimport Home\n",
    });
    expect(links(computed, "Sources/Core/Up.swift")).toEqual(["Modules/Deep/Home/Home.swift", "Sources/Billing/Checkout.swift"]);
    expect(buildGraphFromFiles(computed).notes?.join()).toMatch(/Package.swift works out a target in code on line 3/);
    // A target that is known, in a folder that is not: its import is opaque, and not just a package from outside.
    const lost = project({ "Package.swift": manifest(`${THREE}, .target(name: "Vault", path: base + "Vault")`), "Sources/Core/Up.swift": "import Foundation\nimport Vault\n" });
    expect(buildGraphFromFiles(lost).opaque).toEqual([{ file: "Sources/Core/Up.swift", line: 2, kind: "computed" }]);
    expect(links(lost, "Sources/Core/Up.swift")).toEqual(["pkg Foundation", "pkg Vault"]);
  });

  it("bounds the edges of a type that very many files declare and use", () => {
    const files: Record<string, string> = { "Package.swift": manifest('.target(name: "Big")') };
    for (let i = 0; i < 1200; i++) files[`Sources/Big/${i % 2 ? "A" : "B"}/F${i}.swift`] = i % 3 ? "class X {}\n" : "let a: X? = nil\n";
    const g = buildGraphFromFiles(files);
    expect(g.edges.length).toBeLessThan(110_000);
    expect(g.edges.some((e) => e.from === "Sources/Big/A/F1197.swift" && e.to!.startsWith("Sources/Big/B/"))).toBe(true);
  });

  it("still sees what a name stood for before the change edited Package.swift", () => {
    const moved = project({ "Package.swift": manifest(THREE.replace('"App"', '"Application", path: "Elsewhere"')), "Sources/Core/Up.swift": "import App\n" });
    const g = buildGraphFromFiles(moved, { configBefore: project() });
    expect(failing(checkArchitecture(arch, g)).map((v) => v.id)).toContain("L1:Sources/Core/Up.swift->Sources/App/");
  });

  it("makes a file it cannot read an error, proposes targets or packages as modules, and answers check_import", () => {
    expect(unparsedFiles(buildGraphFromFiles(project({ "Sources/App/Bad.swift": "/* open" }))).map((u) => u.file)).toEqual(["Sources/App/Bad.swift"]);
    expect(inferArchitecture(buildGraphFromFiles(project())).architecture.layers).toEqual(["app", "billing", "core"]);
    const ctx = { arch, files: project() } as never;
    expect(checkImport(ctx, "Sources/Core/Order.swift", "Billing")).toMatchObject({ allowed: false, toModule: "billing" });
    expect(checkImport(ctx, "Sources/Core/New.swift", "Billing.Checkout")).toMatchObject({ allowed: false, toModule: "billing" });
    expect(checkImport(ctx, "Sources/App/main.swift", "Core")).toMatchObject({ allowed: true, toModule: "core" });
    expect(checkImport(ctx, "Sources/App/main.swift", "GRDB")).toMatchObject({ allowed: false });
  });

  it("keeps the edges of very many imports of large targets within bounds, one a folder then", () => {
    const files: Record<string, string> = { "Package.swift": manifest('.target(name: "A"), .target(name: "B")') };
    for (let i = 0; i < 400; i++) {
      files[`Sources/A/F${i}.swift`] = "import B\n";
      files[`Sources/B/${i % 2 ? "X" : "Y"}/F${i}.swift`] = "";
    }
    const g = buildGraphFromFiles(files);
    expect(g.edges.length).toBeLessThan(102_000);
    expect(links(files, "Sources/A/F99.swift").length).toBe(2);
  });
});
