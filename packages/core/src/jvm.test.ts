import { describe, expect, it } from "vitest";
import { buildGraphFromFiles, checkArchitecture, failing, inferArchitecture, unparsedFiles, type Architecture } from "./index.js";
import { jvmIndex, resolveJvmImport, resolveJvmRef, scanJvm } from "./jvm.js";
import { checkImport } from "./tools.js";
import { findServiceRefs } from "./calls.js";

const imports = (code: string, kotlin = false) => scanJvm(code, kotlin).imports.map((i) => `${i.line} ${i.static ? "static " : ""}${i.name}${i.wildcard ? ".*" : ""}`);

describe("reading Java and Kotlin", () => {
  it("reads the package, imports, top level types and names written in full in Java", () => {
    const code = [
      "package com.acme.shop.web;",
      "",
      "import java.util.List;",
      "import static com.acme.shop.billing.Prices.format;",
      "import com.acme.shop.data.*;",
      "",
      "/** import com.fake.Nothing; */",
      "public class OrderPage {",
      '  String s = "import com.fake.Str;";',
      '  String block = """',
      "    import com.fake.Block;",
      '    """;',
      "  char q = '\\'';",
      "  Object b = new com.acme.shop.ui.Button();",
      '  Class<?> c = Class.forName("com.acme.shop.data.Orders");',
      "  Class<?> d = Class.forName(name);",
      "  int n = list.size();",
      "}",
      "record Line(int qty) {}",
    ].join("\n");
    const s = scanJvm(code, false);
    expect(s.pkg).toBe("com.acme.shop.web");
    expect(imports(code)).toEqual(["3 java.util.List", "4 static com.acme.shop.billing.Prices.format", "5 com.acme.shop.data.*"]);
    expect(s.declares.sort()).toEqual(["Line", "OrderPage"]);
    expect(s.refs.map((r) => `${r.line} ${r.name}`)).toEqual(["14 com.acme.shop.ui.Button", "15 com.acme.shop.data.Orders"]);
    expect(s.opaque).toEqual([{ line: 16, kind: "reflect" }]);
  });

  it("reads Kotlin's package, aliases, nested comments, templates and top level functions", () => {
    const code = [
      "@file:JvmName(\"Util\")",
      "package com.acme.shop.util",
      "",
      "import com.acme.shop.data.Orders as Repo",
      "import kotlinx.coroutines.launch",
      "/* outer /* import com.fake.Nested */ still a comment */",
      'val greeting = "Hi ${user.name.ifEmpty { "import com.fake.T" }}"',
      'val raw = """import com.fake.Raw ${1 + 1}"""',
      "fun <T> List<T>.second(): T = this[1]",
      "object Registry",
      "data class Money(val cents: Long)",
      "private val `odd name` = 1",
    ].join("\n");
    const s = scanJvm(code, true);
    expect(s.pkg).toBe("com.acme.shop.util");
    expect(imports(code, true)).toEqual(["4 com.acme.shop.data.Orders", "5 kotlinx.coroutines.launch"]);
    expect(s.declares.sort()).toEqual(["Money", "Registry", "greeting", "odd name", "raw", "second"].sort());
    expect(s.unparsed).toBeUndefined();
  });

  it("is an error, never a pass, for code it cannot read to its end", () => {
    expect(scanJvm("package a;\n/* never closed", false).unparsed).toMatch(/comment that never closes/);
    expect(scanJvm('package a;\nString s = "open;\n', false).unparsed).toMatch(/string that never closes/);
    expect(scanJvm('package a\nval s = """never', true).unparsed).toMatch(/text block that never closes/);
    expect(scanJvm("package a\n/* /* nested */", true).unparsed).toMatch(/comment that never closes/);
  });

  it("resolves an import to the files that declare it, a package outside by its name, and a missing type as unresolved", () => {
    const index = jvmIndex([
      { file: "a/Orders.java", scan: { pkg: "com.acme.data", declares: ["Orders"] } },
      { file: "a/Util.kt", scan: { pkg: "com.acme.util", declares: ["format", "Money"] } },
    ]);
    expect(resolveJvmImport(index, { name: "com.acme.data.Orders", wildcard: false, static: false })).toEqual({ files: ["a/Orders.java"] });
    expect(resolveJvmImport(index, { name: "com.acme.data.Orders.Status", wildcard: false, static: false })).toEqual({ files: ["a/Orders.java"] });
    expect(resolveJvmImport(index, { name: "com.acme.util.format", wildcard: false, static: false })).toEqual({ files: ["a/Util.kt"] });
    expect(resolveJvmImport(index, { name: "com.acme.data", wildcard: true, static: false })).toEqual({ files: ["a/Orders.java"] });
    expect(resolveJvmImport(index, { name: "java.sql.Connection", wildcard: false, static: false })).toEqual({ files: [], pkg: "java.sql" });
    expect(resolveJvmImport(index, { name: "org.springframework.jdbc.core.JdbcTemplate", wildcard: false, static: false })).toEqual({ files: [], pkg: "org.springframework.jdbc.core" });
    expect(resolveJvmImport(index, { name: "com.acme.data.Generated", wildcard: false, static: false })).toEqual({ files: [], unresolved: true });
    expect(resolveJvmRef(index, "user.name.length")).toBeNull();
    expect(resolveJvmRef(index, "java.sql.DriverManager.getConnection")).toEqual({ files: [], pkg: "java.sql" });
  });
});

const arch: Architecture = {
  version: 1,
  modules: {
    web: { paths: ["src/main/java/com/acme/shop/web/**"] },
    billing: { paths: ["src/main/java/com/acme/shop/billing/**"] },
    data: { paths: ["src/main/java/com/acme/shop/data/**"] },
  },
  layers: ["web", "billing", "data"],
  rules: [
    { id: "L1", type: "layers", severity: "block", description: "Down.", rationale: "r" },
    { id: "X1", type: "deny_external", module: "*", except: ["data"], packages: ["java.sql", "org.springframework.jdbc"], severity: "block", description: "JDBC in data.", rationale: "r" },
    { id: "O1", type: "no_opaque_imports", severity: "block", description: "No reflection.", rationale: "r" },
  ],
  exceptions: [],
};
const J = "src/main/java/com/acme/shop";
const project = (over: Record<string, string> = {}) => ({
  "pom.xml": "<project/>",
  [`${J}/web/OrderController.java`]: "package com.acme.shop.web;\nimport com.acme.shop.billing.Checkout;\npublic class OrderController {}\n",
  [`${J}/billing/Checkout.java`]: "package com.acme.shop.billing;\nimport com.acme.shop.data.Orders;\npublic class Checkout {}\n",
  [`${J}/billing/Prices.kt`]: "package com.acme.shop.billing\n\nfun format(cents: Long) = \"$cents\"\n",
  [`${J}/data/Orders.java`]: "package com.acme.shop.data;\nimport java.sql.Connection;\nimport org.springframework.jdbc.core.JdbcTemplate;\npublic class Orders {}\n",
  ...over,
});
const ids = (files: Record<string, string>) => failing(checkArchitecture(arch, buildGraphFromFiles(files))).map((v) => v.id).sort();

describe("Java and Kotlin checked by the rules", () => {
  it("passes imports that point down, across Java and Kotlin", () => {
    expect(ids(project({ [`${J}/web/Pay.kt`]: "package com.acme.shop.web\n\nimport com.acme.shop.billing.format\n" }))).toEqual([]);
    const g = buildGraphFromFiles(project());
    expect(g.edges.some((e) => "to" in e && e.from.endsWith("Checkout.java") && e.to.endsWith("data/Orders.java"))).toBe(true);
  });

  it("fails an upward import, a name written out in full, a denied package by its prefix, and reflection", () => {
    expect(ids(project({ [`${J}/data/Up.java`]: "package com.acme.shop.data;\nimport com.acme.shop.web.OrderController;\nclass Up {}\n" }))).toEqual([
      `L1:${J}/data/Up.java->${J}/web/OrderController.java`,
    ]);
    expect(ids(project({ [`${J}/data/Sneaky.java`]: "package com.acme.shop.data;\nclass Sneaky { Object o = new com.acme.shop.web.OrderController(); }\n" }))).toEqual([
      `L1:${J}/data/Sneaky.java->${J}/web/OrderController.java`,
    ]);
    const denied = ids(project({ [`${J}/web/Raw.java`]: "package com.acme.shop.web;\nimport org.springframework.jdbc.core.JdbcTemplate;\nclass Raw {}\n" }));
    expect(denied.some((id) => id.startsWith("X1:") && id.includes("Raw.java"))).toBe(true);
    const reflect = ids(project({ [`${J}/web/Load.java`]: "package com.acme.shop.web;\nclass Load { Object o = Class.forName(args[0]); }\n" }));
    expect(reflect.some((id) => id.startsWith("O1:"))).toBe(true);
  });

  it("makes a file it cannot read an error of the check", () => {
    const g = buildGraphFromFiles(project({ [`${J}/web/Broken.java`]: "package com.acme.shop.web;\nclass Broken { String s = \"open; }\n" }));
    expect(unparsedFiles(g).map((u) => u.file)).toEqual([`${J}/web/Broken.java`]);
  });

  it("proposes the folders under the packages as modules, in their layer order", () => {
    const inferred = inferArchitecture(buildGraphFromFiles(project({ [`src/test/java/com/acme/shop/web/OrderControllerTest.java`]: "package com.acme.shop.web;\nclass OrderControllerTest {}\n" })));
    expect(Object.keys(inferred.architecture.modules).sort()).toEqual(["billing", "data", "web"]);
    expect(inferred.architecture.modules.web.paths).toEqual([`${J}/web/**`]);
    expect(inferred.architecture.layers).toEqual(["web", "billing", "data"]);
  });

  it("answers check_import for a Java or Kotlin name as the check resolves it, and reads System.getenv", () => {
    const ctx = { arch, files: project() } as never;
    expect(checkImport(ctx, `${J}/data/Orders.java`, "com.acme.shop.web.OrderController")).toMatchObject({ allowed: false, toModule: "web" });
    expect(checkImport(ctx, `${J}/web/OrderController.java`, "com.acme.shop.data.Orders")).toMatchObject({ allowed: true, toModule: "data" });
    expect(checkImport(ctx, `${J}/web/OrderController.java`, "java.sql.Connection")).toMatchObject({ allowed: false });
    expect(findServiceRefs("Client.java", 'String url = System.getenv("BILLING_URL");').map((r) => `${r.kind} ${r.name}`)).toEqual(["env BILLING_URL"]);
  });
});
