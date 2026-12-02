import { describe, expect, it } from "vitest";
import { buildGraphFromFiles, checkArchitecture, failing, inferArchitecture, unparsedFiles, type Architecture } from "./index.js";
import { parseCargo, scanRust } from "./rust.js";
import { checkImport } from "./tools.js";

describe("reading Rust", () => {
  it("reads use trees, mod declarations, paths in code and include!, never in strings or comments", () => {
    const code = [
      "use crate::db::{self, orders::Order, Pool as P};",
      "use super::*;",
      "pub(crate) use serde::Serialize;",
      "extern crate log;",
      "// use crate::fake::comment;",
      "/* outer /* use crate::fake::nested; */ still */",
      'const S: &str = "use crate::fake::string;";',
      'const R: &str = r#"use crate::fake::"raw";"#;',
      "const C: char = '\\'';",
      "#[path = \"legacy/old.rs\"]",
      "mod old;",
      "mod api;",
      "fn f<'a>(x: &'a str) -> Vec<u8> {",
      "    let o = crate::billing::invoice::create();",
      "    let v = Vec::<u8>::new();",
      "    let r#type = 1;",
      '    include!("generated.rs");',
      "    include!(concat!(env!(\"OUT_DIR\"), \"/x.rs\"));",
      "    v",
      "}",
      "#[cfg(test)]",
      "mod tests { use super::f; }",
    ].join("\n");
    const s = scanRust(code);
    expect(s.unparsed).toBeUndefined();
    expect(s.uses.map((u) => `${u.line} ${u.path.join("::")}`)).toEqual(["1 crate::db", "1 crate::db::orders::Order", "1 crate::db::Pool", "2 super", "3 serde::Serialize", "4 ::::log", "22 super::f"]);
    expect(s.mods).toEqual([{ name: "old", path: "legacy/old.rs", line: 11 }, { name: "api", line: 12 }]);
    expect(s.inline).toEqual([["tests"]]);
    expect(s.refs.map((r) => r.path.join("::"))).toEqual(["crate::billing::invoice::create"]);
    expect(s.refs.some((r) => r.path.includes("fake"))).toBe(false);
    expect(s.includes).toEqual([{ path: "generated.rs", line: 17 }]);
    expect(s.opaque).toEqual([{ line: 18, kind: "require" }]);
  });

  it("is an error, never a pass, for code it cannot read to its end", () => {
    expect(scanRust("/* /* nested */").unparsed).toMatch(/comment that never closes/);
    expect(scanRust('fn f() { let s = "open; }').unparsed).toMatch(/string that never closes/);
    expect(scanRust('fn f() { let s = r#"open"; }').unparsed).toMatch(/raw string that never closes/);
  });

  it("reads a Cargo.toml's package name and dependencies", () => {
    const c = parseCargo('[package]\nname = "shop-core"\n\n[dependencies]\nserde = { version = "1" }\nsqlx = "0.7"\n\n[dev-dependencies]\ntokio-test = "0.4"\n\n[dependencies.reqwest]\nversion = "0.12"\n', "crates/core");
    expect(c.name).toBe("shop_core");
    expect([...c.deps].sort()).toEqual(["reqwest", "serde", "sqlx", "tokio_test"]);
  });
});

const arch: Architecture = {
  version: 1,
  modules: { api: { paths: ["src/api/**"] }, billing: { paths: ["src/billing/**"] }, db: { paths: ["src/db/**"] } },
  layers: ["api", "billing", "db"],
  rules: [
    { id: "L1", type: "layers", severity: "block", description: "Down.", rationale: "r" },
    { id: "X1", type: "deny_external", module: "*", except: ["db"], packages: ["sqlx"], severity: "block", description: "sqlx in db.", rationale: "r" },
  ],
  exceptions: [],
};
const project = (over: Record<string, string> = {}) => ({
  "Cargo.toml": '[package]\nname = "shop"\n\n[dependencies]\nsqlx = "0.7"\nserde = "1"\n',
  "src/main.rs": "mod api;\nmod billing;\nmod db;\nfn main() { api::run(); }\n",
  "src/api/mod.rs": "use crate::billing::checkout;\npub fn run() { checkout::pay(); }\n",
  "src/billing/mod.rs": "pub mod checkout;\n",
  "src/billing/checkout.rs": "use crate::db::orders::Order;\nuse super::super::db;\npub fn pay() {}\n",
  "src/db/mod.rs": "pub mod orders;\n",
  "src/db/orders.rs": "use sqlx::PgPool;\npub struct Order;\n",
  ...over,
});
const ids = (files: Record<string, string>) => failing(checkArchitecture(arch, buildGraphFromFiles(files))).map((v) => v.id).sort();

describe("Rust checked by the rules", () => {
  it("passes uses that point down through the module tree, and resolves super and crate paths", () => {
    expect(ids(project())).toEqual([]);
    const g = buildGraphFromFiles(project());
    const to = (from: string) => g.edges.filter((e) => "to" in e && e.from === from).map((e) => (e as { to: string }).to).sort();
    expect(to("src/billing/checkout.rs")).toEqual(["src/db/mod.rs", "src/db/orders.rs"]);
    expect(to("src/api/mod.rs")).toEqual(["src/billing/checkout.rs"]);
  });

  it("fails an upward use, a path written in the code, and a denied crate", () => {
    expect(ids(project({ "src/db/orders.rs": "use crate::api;\npub struct Order;\n" }))).toEqual(["L1:src/db/orders.rs->src/api/mod.rs"]);
    expect(ids(project({ "src/db/orders.rs": "pub fn f() { crate::api::run(); }\n" }))).toEqual(["L1:src/db/orders.rs->src/api/mod.rs"]);
    expect(ids(project({ "src/api/raw.rs": "use sqlx::query;\n" })).some((id) => id.startsWith("X1:"))).toBe(true);
  });

  it("follows a workspace's crates by their names, makes unreadable files an error, and answers check_import", () => {
    const ws = {
      "Cargo.toml": '[workspace]\nmembers = ["crates/*"]\n',
      "crates/web/Cargo.toml": '[package]\nname = "shop-web"\n[dependencies]\nshop-core = { path = "../core" }\n',
      "crates/web/src/main.rs": "use shop_core::orders::Order;\nfn main() {}\n",
      "crates/core/Cargo.toml": '[package]\nname = "shop-core"\n',
      "crates/core/src/lib.rs": "pub mod orders;\n",
      "crates/core/src/orders.rs": "pub struct Order;\n",
    };
    const g = buildGraphFromFiles(ws);
    expect(g.edges.some((e) => "to" in e && e.from === "crates/web/src/main.rs" && e.to === "crates/core/src/orders.rs")).toBe(true);
    expect(inferArchitecture(g).architecture.layers).toEqual(["web", "core"]);
    expect(unparsedFiles(buildGraphFromFiles(project({ "src/api/bad.rs": "/* open" }))).map((u) => u.file)).toEqual(["src/api/bad.rs"]);
    const ctx = { arch, files: project() } as never;
    expect(checkImport(ctx, "src/db/orders.rs", "crate::api")).toMatchObject({ allowed: false, toModule: "api" });
    expect(checkImport(ctx, "src/api/mod.rs", "crate::db::orders::Order")).toMatchObject({ allowed: true, toModule: "db" });
  });
});
