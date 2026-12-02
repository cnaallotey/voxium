import { describe, expect, it } from "vitest";
import { buildGraphFromFiles, checkArchitecture, failing, inferArchitecture, unparsedFiles, type Architecture } from "./index.js";
import { phpIndex, resolvePhpName, scanPhp } from "./php.js";
import { checkImport } from "./tools.js";

describe("reading PHP", () => {
  it("reads uses, namespaces, declarations, qualified names and includes, never in strings, comments or HTML", () => {
    const code = [
      "<p>use Fake\\Html;</p>",
      "<?php",
      "",
      "namespace App\\Http\\Controllers;",
      "",
      "use App\\Models\\User;",
      "use App\\Services\\{Billing, Mail as Mailer, function send_receipt};",
      "use Illuminate\\Http\\Request;",
      "# use Fake\\Hash;",
      "// use Fake\\Slash; ?> <b>use Fake\\AfterClose;</b> <?php",
      "/* use Fake\\Block; */",
      "#[Route('/orders')]",
      "final class OrderController extends Controller {",
      "  use HasFactory, \\App\\Support\\Loggable;",
      "  public function show(Request $r) {",
      "    $s = 'use Fake\\\\Single';",
      '    $d = "Hello {$r->user()->name} use Fake\\\\Double";',
      "    $h = <<<SQL",
      "      select * from orders -- use Fake\\Heredoc",
      "      SQL;",
      "    $m = new \\App\\Models\\Order();",
      "    $x = Models\\Refund::class;",
      "    $f = function () use ($r) { return $r; };",
      "    $o = new $className();",
      "    require __DIR__ . '/helpers.php';",
      "    include $path;",
      "  }",
      "}",
      "function helper() {}",
    ].join("\n");
    const s = scanPhp(code, "app/Http/Controllers/OrderController.php");
    expect(s.unparsed).toBeUndefined();
    expect(s.namespaces).toEqual(["App\\Http\\Controllers"]);
    expect(s.uses.map((u) => `${u.line} ${u.kind} ${u.name}`)).toEqual([
      "6 class App\\Models\\User",
      "7 class App\\Services\\Billing",
      "7 class App\\Services\\Mail",
      "7 function App\\Services\\send_receipt",
      "8 class Illuminate\\Http\\Request",
    ]);
    expect(s.declares.sort()).toEqual(["App\\Http\\Controllers\\OrderController", "App\\Http\\Controllers\\helper"]);
    expect(s.refs.map((r) => r.name)).toEqual(["App\\Http\\Controllers\\HasFactory", "App\\Support\\Loggable", "App\\Models\\Order", "App\\Http\\Controllers\\Models\\Refund"]);
    expect(s.includes).toEqual([{ path: "app/Http/Controllers/helpers.php", line: 25 }]);
    expect(s.opaque.map((o) => `${o.line} ${o.kind}`)).toEqual(["24 reflect", "26 require"]);
  });

  it("is an error, never a pass, for code it cannot read to its end", () => {
    expect(scanPhp("<?php /* open").unparsed).toMatch(/comment that never closes/);
    expect(scanPhp("<?php $a = 'open;").unparsed).toMatch(/string that never closes/);
    expect(scanPhp("<?php $a = <<<EOT\nnever closed\n").unparsed).toMatch(/heredoc that never closes/);
  });

  it("resolves names case blind to the files that declare them, and a vendor's by its namespace", () => {
    const index = phpIndex([{ file: "app/Models/User.php", scan: { namespaces: ["App\\Models"], declares: ["App\\Models\\User"] } }]);
    expect(resolvePhpName(index, "App\\Models\\User", true)).toEqual({ files: ["app/Models/User.php"] });
    expect(resolvePhpName(index, "app\\models\\user", true)).toEqual({ files: ["app/Models/User.php"] });
    expect(resolvePhpName(index, "App\\Models", true)).toEqual({ files: [] });
    expect(resolvePhpName(index, "App\\Models\\Missing", true)).toEqual({ files: [], unresolved: true });
    expect(resolvePhpName(index, "Illuminate\\Support\\Facades\\DB", true)).toEqual({ files: [], pkg: "Illuminate\\Support\\Facades" });
    expect(resolvePhpName(index, "Somebody\\Thing", false)).toBeNull();
  });
});

const arch: Architecture = {
  version: 1,
  modules: { http: { paths: ["app/Http/**"] }, services: { paths: ["app/Services/**"] }, models: { paths: ["app/Models/**"] } },
  layers: ["http", "services", "models"],
  rules: [
    { id: "L1", type: "layers", severity: "block", description: "Down.", rationale: "r" },
    { id: "X1", type: "deny_external", module: "*", except: ["models"], packages: ["Illuminate\\Database"], severity: "block", description: "Eloquent in models.", rationale: "r" },
    { id: "O1", type: "no_opaque_imports", severity: "block", description: "No dynamic classes.", rationale: "r" },
  ],
  exceptions: [],
};
const project = (over: Record<string, string> = {}) => ({
  "composer.json": "{}",
  "app/Http/Controllers/OrderController.php": "<?php\nnamespace App\\Http\\Controllers;\nuse App\\Services\\Checkout;\nclass OrderController {}\n",
  "app/Services/Checkout.php": "<?php\nnamespace App\\Services;\nuse App\\Models\\Order;\nclass Checkout {}\n",
  "app/Models/Order.php": "<?php\nnamespace App\\Models;\nuse Illuminate\\Database\\Eloquent\\Model;\nclass Order extends Model {}\n",
  ...over,
});
const ids = (files: Record<string, string>) => failing(checkArchitecture(arch, buildGraphFromFiles(files))).map((v) => v.id).sort();

describe("PHP checked by the rules", () => {
  it("passes uses that point down, and fails an upward one, a qualified name, a denied namespace and new $class", () => {
    expect(ids(project())).toEqual([]);
    expect(ids(project({ "app/Models/Up.php": "<?php\nnamespace App\\Models;\nuse App\\Http\\Controllers\\OrderController;\nclass Up {}\n" }))).toEqual(["L1:app/Models/Up.php->app/Http/Controllers/OrderController.php"]);
    expect(ids(project({ "app/Models/Sneaky.php": "<?php\nnamespace App\\Models;\nclass Sneaky { function a() { return new \\App\\Http\\Controllers\\OrderController(); } }\n" }))).toEqual([
      "L1:app/Models/Sneaky.php->app/Http/Controllers/OrderController.php",
    ]);
    expect(ids(project({ "app/Http/Db.php": "<?php\nnamespace App\\Http;\nuse Illuminate\\Database\\Capsule\\Manager;\nclass Db {}\n" })).some((id) => id.startsWith("X1:"))).toBe(true);
    expect(ids(project({ "app/Http/Make.php": "<?php\nnamespace App\\Http;\nclass Make { function a($c) { return new $c(); } }\n" })).some((id) => id.startsWith("O1:"))).toBe(true);
  });

  it("makes a file it cannot read an error, proposes Laravel's app folders as modules, and answers check_import", () => {
    expect(unparsedFiles(buildGraphFromFiles(project({ "app/Http/Broken.php": "<?php\n$a = 'open;\n" }))).map((u) => u.file)).toEqual(["app/Http/Broken.php"]);
    const inferred = inferArchitecture(buildGraphFromFiles(project()));
    expect(inferred.architecture.layers).toEqual(["http", "services", "models"]);
    const ctx = { arch, files: project() } as never;
    expect(checkImport(ctx, "app/Models/Order.php", "App\\Http\\Controllers\\OrderController")).toMatchObject({ allowed: false, toModule: "http" });
    expect(checkImport(ctx, "app/Http/Controllers/OrderController.php", "App\\Models\\Order")).toMatchObject({ allowed: true, toModule: "models" });
  });
});
