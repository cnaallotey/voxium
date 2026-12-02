import { describe, expect, it } from "vitest";
import { buildGraphFromFiles, checkArchitecture, failing, inferArchitecture, unparsedFiles, type Architecture } from "./index.js";
import { csIndex, resolveCsRef, resolveCsUsing, scanCs } from "./csharp.js";
import { checkImport } from "./tools.js";

describe("reading C#", () => {
  it("reads usings, namespaces, top level types and names written in full, never inside strings or comments", () => {
    const code = [
      "using System;",
      "using static Acme.Shop.Billing.Prices;",
      "using Repo = Acme.Shop.Data.OrderRepository;",
      "global using Acme.Shop.Data;",
      "#region using Fake.Region;",
      "#endregion",
      "namespace Acme.Shop.Web;",
      "",
      "/* using Fake.Comment; */",
      "public sealed class OrderController : ControllerBase where T : class {",
      '  string a = "using Fake.Str;";',
      '  string b = @"using ""Fake"".Verbatim;',
      '    still verbatim";',
      '  string c = $"total {Format(x, "using Fake.Hole")} {{braces}}";',
      '  string d = """',
      "    using Fake.Raw;",
      '    """;',
      "  char q = '\\'';",
      "  var o = new Acme.Shop.Ui.Button();",
      '  var t = Type.GetType("Acme.Shop.Data.Orders");',
      "  var u = Type.GetType(name);",
      "  void Run() { using (var s = Open()) { } using var r = Open(); }",
      "}",
      "public record struct Line(int Qty);",
      "public delegate void Paid(int cents);",
    ].join("\n");
    const s = scanCs(code);
    expect(s.unparsed).toBeUndefined();
    expect(s.usings.map((u) => `${u.line} ${u.static ? "static " : ""}${u.name}`)).toEqual([
      "1 System",
      "2 static Acme.Shop.Billing.Prices",
      "3 static Acme.Shop.Data.OrderRepository",
      "4 Acme.Shop.Data",
    ]);
    expect(s.namespaces).toEqual(["Acme.Shop.Web"]);
    expect(s.types.sort()).toEqual(["Acme.Shop.Web.Line", "Acme.Shop.Web.OrderController", "Acme.Shop.Web.Paid"]);
    expect(s.refs.map((r) => r.name)).toEqual(expect.arrayContaining(["Acme.Shop.Ui.Button", "Acme.Shop.Data.Orders"]));
    expect(s.refs.some((r) => r.name.startsWith("Fake"))).toBe(false);
    expect(s.opaque).toEqual([{ line: 21, kind: "reflect" }]);
  });

  it("reads block namespaces, nested ones and usings inside them", () => {
    const s = scanCs("namespace Acme.Shop {\n  using Acme.Shop.Data;\n  namespace Web {\n    class A {}\n  }\n  class B {}\n}\n");
    expect(s.namespaces.sort()).toEqual(["Acme.Shop", "Acme.Shop.Web"]);
    expect(s.types.sort()).toEqual(["Acme.Shop.B", "Acme.Shop.Web.A"]);
    expect(s.usings.map((u) => u.name)).toEqual(["Acme.Shop.Data"]);
  });

  it("is an error, never a pass, for code it cannot read to its end", () => {
    expect(scanCs("class A { /* open").unparsed).toMatch(/comment that never closes/);
    expect(scanCs('class A { string s = "open;\n }').unparsed).toMatch(/string that never closes/);
    expect(scanCs('class A { string s = """\nraw').unparsed).toMatch(/raw string that never closes/);
    expect(scanCs('class A { string s = $"{ Go(";').unparsed).toBeDefined();
  });

  it("resolves a using to the files of its namespace, a type to its file, and a namespace outside by its name", () => {
    const index = csIndex([
      { file: "Data/Orders.cs", scan: { namespaces: ["Acme.Shop.Data"], types: ["Acme.Shop.Data.Orders"] } },
      { file: "Data/Refunds.cs", scan: { namespaces: ["Acme.Shop.Data"], types: ["Acme.Shop.Data.Refunds"] } },
    ]);
    expect(resolveCsUsing(index, { name: "Acme.Shop.Data", static: false })).toEqual({ files: ["Data/Orders.cs", "Data/Refunds.cs"] });
    expect(resolveCsUsing(index, { name: "Acme.Shop.Data.Orders", static: true })).toEqual({ files: ["Data/Orders.cs"] });
    expect(resolveCsUsing(index, { name: "Acme.Shop", static: false })).toEqual({ files: [] });
    expect(resolveCsUsing(index, { name: "Microsoft.EntityFrameworkCore", static: false })).toEqual({ files: [], pkg: "Microsoft.EntityFrameworkCore" });
    expect(resolveCsUsing(index, { name: "Acme.Shop.Missing", static: false })).toEqual({ files: [], unresolved: true });
    expect(resolveCsRef(index, "Acme.Shop.Data.Orders.Find")).toEqual({ files: ["Data/Orders.cs"] });
    expect(resolveCsRef(index, "System.Data.SqlClient.SqlConnection")).toEqual({ files: [], pkg: "System.Data.SqlClient" });
    expect(resolveCsRef(index, "Console.WriteLine")).toBeNull();
  });
});

const arch: Architecture = {
  version: 1,
  modules: { web: { paths: ["src/Acme.Shop.Web/**"] }, billing: { paths: ["src/Acme.Shop.Billing/**"] }, data: { paths: ["src/Acme.Shop.Data/**"] } },
  layers: ["web", "billing", "data"],
  rules: [
    { id: "L1", type: "layers", severity: "block", description: "Down.", rationale: "r" },
    { id: "X1", type: "deny_external", module: "*", except: ["data"], packages: ["Microsoft.EntityFrameworkCore"], severity: "block", description: "EF in data.", rationale: "r" },
    { id: "O1", type: "no_opaque_imports", severity: "block", description: "No reflection.", rationale: "r" },
  ],
  exceptions: [],
};
const project = (over: Record<string, string> = {}) => ({
  "Acme.Shop.sln": "",
  "src/Acme.Shop.Web/Acme.Shop.Web.csproj": "<Project />",
  "src/Acme.Shop.Web/Controllers/OrderController.cs": "using Acme.Shop.Billing;\n\nnamespace Acme.Shop.Web.Controllers;\n\npublic class OrderController {}\n",
  "src/Acme.Shop.Billing/Checkout.cs": "using Acme.Shop.Data;\n\nnamespace Acme.Shop.Billing;\n\npublic class Checkout {}\n",
  "src/Acme.Shop.Data/OrderRepository.cs": "using Microsoft.EntityFrameworkCore;\nusing Microsoft.EntityFrameworkCore.Metadata;\n\nnamespace Acme.Shop.Data;\n\npublic class OrderRepository {}\n",
  ...over,
});
const ids = (files: Record<string, string>) => failing(checkArchitecture(arch, buildGraphFromFiles(files))).map((v) => v.id).sort();

describe("C# checked by the rules", () => {
  it("passes usings that point down", () => {
    expect(ids(project())).toEqual([]);
  });

  it("fails an upward using, a name written in full, a denied namespace by its prefix, and reflection", () => {
    const D = "src/Acme.Shop.Data";
    expect(ids(project({ [`${D}/Up.cs`]: "using Acme.Shop.Web.Controllers;\nnamespace Acme.Shop.Data;\nclass Up {}\n" })).some((id) => id.startsWith(`L1:${D}/Up.cs->`))).toBe(true);
    expect(ids(project({ [`${D}/Sneaky.cs`]: "namespace Acme.Shop.Data;\nclass Sneaky { object o = new Acme.Shop.Web.Controllers.OrderController(); }\n" })).some((id) => id.startsWith(`L1:${D}/Sneaky.cs->`))).toBe(true);
    const denied = ids(project({ "src/Acme.Shop.Web/Db.cs": "using Microsoft.EntityFrameworkCore.Storage;\nnamespace Acme.Shop.Web;\nclass Db {}\n" }));
    expect(denied.some((id) => id.startsWith("X1:") && id.includes("Db.cs"))).toBe(true);
    const reflect = ids(project({ "src/Acme.Shop.Web/Load.cs": "namespace Acme.Shop.Web;\nclass Load { object o = Assembly.Load(name); }\n" }));
    expect(reflect.some((id) => id.startsWith("O1:"))).toBe(true);
  });

  it("makes a file it cannot read an error of the check", () => {
    const g = buildGraphFromFiles(project({ "src/Acme.Shop.Web/Broken.cs": 'namespace Acme.Shop.Web;\nclass Broken { string s = "open; }\n' }));
    expect(unparsedFiles(g).map((u) => u.file)).toEqual(["src/Acme.Shop.Web/Broken.cs"]);
  });

  it("proposes each project folder as a module, in layer order, and answers check_import", () => {
    const inferred = inferArchitecture(buildGraphFromFiles(project()));
    expect(Object.keys(inferred.architecture.modules).sort()).toEqual(["acme_shop_billing", "acme_shop_data", "acme_shop_web"]);
    expect(inferred.architecture.layers).toEqual(["acme_shop_web", "acme_shop_billing", "acme_shop_data"]);
    const ctx = { arch, files: project() } as never;
    expect(checkImport(ctx, "src/Acme.Shop.Data/OrderRepository.cs", "Acme.Shop.Web.Controllers")).toMatchObject({ allowed: false, toModule: "web" });
    expect(checkImport(ctx, "src/Acme.Shop.Web/Controllers/OrderController.cs", "Acme.Shop.Data.OrderRepository")).toMatchObject({ allowed: true, toModule: "data" });
  });
});
