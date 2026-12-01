import { describe, expect, it } from "vitest";
import { describeRuleChanges } from "./changes.js";
import { checkArchitecture } from "./check.js";
import { findTableWrites, sameTable } from "./data.js";
import { renderAgentRules } from "./generate.js";
import { buildGraphFromFiles } from "./graph.js";
import { validateArchitecture } from "./schema.js";
import { applySystemMap, systemMapErrors, systemSlice, type SystemMapVersion } from "./system.js";
import { getSystemContext } from "./tools.js";
import type { Architecture } from "./types.js";

const MAP: SystemMapVersion = {
  version: 4,
  services: [
    { name: "orders", repo: "acme/orders" },
    { name: "billing", repo: "acme/mono", paths: ["services/billing/**"] },
    { name: "admin", repo: "acme/mono", paths: ["services/admin/**"] },
  ],
  contracts: [],
  data: [
    { name: "orders", kind: "table", owner: "orders" },
    { name: "billing.invoices", kind: "table", owner: "billing" },
    { name: "audit_log", kind: "table", owner: "admin" },
    { name: "orders.created", kind: "topic", owner: "orders" },
    { name: "acme-receipts", kind: "bucket", owner: "billing" },
  ],
};

const arch = (extra: Partial<Architecture> = {}): Architecture => ({
  version: 1,
  modules: { app: { paths: ["**"] } },
  layers: ["app"],
  rules: [],
  exceptions: [],
  ...extra,
});

const check = (a: Architecture, files: Record<string, string>, paths?: string[]) =>
  checkArchitecture(a, buildGraphFromFiles(files, paths ? { paths } : {})).violations.filter((v) => v.ruleId === "SYS-DATA");

describe("finding writes to tables", () => {
  it("reads the statements that change a table, in SQL files and in strings of code", () => {
    const sql = [
      "-- INSERT INTO commented_out VALUES (1);",
      "CREATE TABLE IF NOT EXISTS public.orders (id int);",
      "insert into Orders (id) values (1);",
      'UPDATE "billing"."invoices" AS i SET paid = true;',
      "DELETE FROM `audit_log` WHERE id = 1;",
      "ALTER TABLE ONLY orders ADD COLUMN x int;",
      "DROP TABLE IF EXISTS [old_things];",
      "TRUNCATE TABLE sessions;",
      "COPY imports (a, b) FROM '/tmp/x.csv';",
      "COPY exports TO '/tmp/y.csv';",
      "MERGE INTO stock USING x ON (1=1);",
      "SELECT * FROM orders;",
    ].join("\n");
    expect(findTableWrites("db/001.sql", sql).map((w) => `${w.line} ${w.op} ${w.table}`)).toEqual([
      "2 CREATE public.orders",
      "3 INSERT orders",
      "4 UPDATE billing.invoices",
      "5 DELETE audit_log",
      "6 ALTER orders",
      "7 DROP old_things",
      "8 TRUNCATE sessions",
      "9 COPY imports",
      "11 MERGE stock",
    ]);
    const code = [
      "// UPDATE orders SET x = 1",
      "await db.query(`INSERT INTO orders (id)",
      "  VALUES ($1)`, [id]);",
      'const t = "update the orders later";',
      "db.update(orders).set({ x: 1 });",
      'cursor.execute("UPDATE orders o SET total = 0")',
    ].join("\n");
    expect(findTableWrites("src/a.ts", code).map((w) => `${w.line} ${w.op} ${w.table}`)).toEqual(["2 INSERT orders", "6 UPDATE orders"]);
  });

  it("compares names as far as both go", () => {
    expect(sameTable("orders", "public.orders")).toBe(true);
    expect(sameTable("public.orders", "orders")).toBe(true);
    expect(sameTable("billing.invoices", "audit.invoices")).toBe(false);
    expect(sameTable("Orders", "orders")).toBe(true);
    expect(sameTable("orders", "orders_archive")).toBe(false);
  });
});

describe("data in the system map", () => {
  it("validates tables, topics and buckets and their owners", () => {
    const { version: _, ...map } = MAP;
    expect(systemMapErrors(map)).toEqual([]);
    const errs = (data: unknown) => systemMapErrors({ ...map, data }).join("\n");
    expect(errs([{ name: "orders", kind: "table", owner: "nobody" }])).toMatch(/must be a service of the map/);
    expect(errs([{ name: "bad name", kind: "table", owner: "orders" }])).toMatch(/as SQL names it/);
    expect(errs([{ name: "x", kind: "queue", owner: "orders" }])).toMatch(/table, topic, bucket/);
    expect(errs([{ name: "orders", kind: "table", owner: "orders" }, { name: "ORDERS", kind: "table", owner: "billing" }])).toMatch(/listed twice/);
    expect(errs([{ name: "orders", kind: "table", owner: "orders" }, { name: "orders", kind: "topic", owner: "billing" }])).toBe("");
  });

  it("gives each repository the tables rule, unless its one service owns every table", () => {
    const rule = systemSlice(MAP, "acme/orders").rules.find((r) => r.id === "SYS-DATA")!;
    expect(rule).toMatchObject({
      type: "data_ownership",
      services: [{ name: "orders" }],
      tables: [
        { name: "orders", owner: "orders" },
        { name: "billing.invoices", owner: "billing" },
        { name: "audit_log", owner: "admin" },
      ],
      system: { version: 4 },
    });
    expect(rule.description).toBe("orders writes only the tables, topics and buckets the system map says it owns: orders, orders.created.");
    const mono = systemSlice(MAP, "acme/mono").rules.find((r) => r.id === "SYS-DATA")!;
    expect(mono).toMatchObject({ services: [{ name: "billing", paths: ["services/billing/**"] }, { name: "admin", paths: ["services/admin/**"] }] });
    const alone: SystemMapVersion = { ...MAP, data: [{ name: "orders", kind: "table", owner: "orders" }] };
    expect(systemSlice(alone, "acme/orders").rules.some((r) => r.id === "SYS-DATA")).toBe(false);
    expect(systemSlice({ ...MAP, data: [] }, "acme/mono").rules.some((r) => r.id === "SYS-DATA")).toBe(false);
  });

  it("puts the map's data in meta.system, and refuses a repository's own SYS-DATA", () => {
    const a = applySystemMap(arch(), MAP, "acme/orders", "acme");
    expect(a.conflicts).toEqual([]);
    expect(validateArchitecture(a.arch).errors).toEqual([]);
    expect(a.arch.meta?.system?.data).toHaveLength(5);
    const own = arch({ rules: [{ id: "SYS-DATA", type: "no_cycles", description: "x", rationale: "x", severity: "block" }] });
    expect(applySystemMap(own, MAP, "acme/orders", "acme").conflicts.join("\n")).toMatch(/its own rule SYS-DATA/);
  });

  it("validates a data_ownership rule", () => {
    const rule = { id: "DATA1", type: "data_ownership", tables: [{ name: "orders", owner: "orders" }], services: [{ name: "orders" }], description: "x", rationale: "x", severity: "block" };
    expect(validateArchitecture(arch({ rules: [rule as never] })).errors).toEqual([]);
    expect(validateArchitecture(arch({ rules: [{ ...rule, tables: [] } as never] })).ok).toBe(false);
    expect(validateArchitecture(arch({ rules: [{ ...rule, tables: [{ name: "a b", owner: "orders" }] } as never] })).ok).toBe(false);
    expect(validateArchitecture(arch({ rules: [{ ...rule, services: [] } as never] })).ok).toBe(false);
    expect(validateArchitecture(arch({ rules: [{ ...rule, id: "SYS-DATA", system: { version: 1 } } as never] })).errors).toEqual([]);
    expect(validateArchitecture(arch({ rules: [{ ...rule, id: "SYS-DATA", type: "no_cycles", system: { version: 1 } } as never] })).ok).toBe(false);
  });
});

describe("checking who writes each table", () => {
  it("fails a service that writes another service's table, and passes its own", () => {
    const a = applySystemMap(arch(), MAP, "acme/orders", "acme").arch;
    const found = check(a, {
      "migrations/001.sql": "CREATE TABLE orders (id int);\nINSERT INTO audit_log VALUES (1);\n",
      "src/repo.ts": 'export const q = () => db.query("UPDATE billing.invoices SET paid = true");\n',
      "src/repo.test.ts": 'db.query("INSERT INTO audit_log VALUES (2)");\n',
    });
    expect(found.map((v) => v.id)).toEqual(["SYS-DATA:src/repo.ts->billing.invoices", "SYS-DATA:migrations/001.sql->audit_log"]);
    expect(found[1].message).toBe("migrations/001.sql writes to the table audit_log (INSERT), which the admin service owns in the system map, not orders.");
    expect(found[1].line).toBe(2);
    expect(found[0].fix).toMatch(/through its API or an event/);
  });

  it("judges shared code by the services that import it, and code no service imports as the repository", () => {
    const a = applySystemMap(arch(), MAP, "acme/mono", "acme").arch;
    const files = {
      "services/billing/pay.ts": 'import { save } from "../../shared/db";\nexport const p = save;\n',
      "services/admin/log.ts": 'export const l = () => db.query("INSERT INTO audit_log VALUES (1)");\n',
      "services/admin/bad.ts": 'export const b = () => db.query("DELETE FROM billing.invoices");\n',
      "shared/db.ts": 'import { sql } from "./sql";\nexport const save = () => sql("INSERT INTO invoices VALUES (1)");\nexport const log = () => sql("INSERT INTO audit_log VALUES (1)");\n',
      "shared/sql.ts": "export const sql = (q: string) => q;\n",
      "db/schema.sql": "CREATE TABLE billing.invoices (id int);\nCREATE TABLE orders (id int);\n",
    };
    const found = check(a, files);
    expect(found.map((v) => v.id).sort()).toEqual([
      "SYS-DATA:db/schema.sql->orders",
      "SYS-DATA:services/admin/bad.ts->billing.invoices",
      "SYS-DATA:shared/db.ts->audit_log",
    ]);
    expect(found.find((v) => v.file === "shared/db.ts")!.message).toBe(
      "shared/db.ts writes to the table audit_log (INSERT) and is imported by the code of billing, but the admin service owns audit_log in the system map.",
    );
    expect(found.find((v) => v.file === "db/schema.sql")!.message).toMatch(/This repository is billing, admin\.$/);
  });

  it("fails a SQL file that could not be read, and leaves out ignored files", () => {
    const a = applySystemMap(arch({ ignore: ["vendor/**"] }), MAP, "acme/orders", "acme").arch;
    const found = check(a, { "src/a.ts": "export const a = 1;\n", "vendor/x.sql": "INSERT INTO audit_log VALUES (1);" }, ["src/a.ts", "vendor/x.sql", "db/huge.sql", "vendor/big.sql"]);
    expect(found.map((v) => v.id)).toEqual(["SYS-DATA:unread:db/huge.sql"]);
  });

  it("tells agents which tables they own, and answers who owns one", () => {
    const a = applySystemMap(arch(), MAP, "acme/mono", "acme").arch;
    expect(renderAgentRules(a)).toMatch(/Data \(SYS-DATA\): this repository's services own the table `billing.invoices` \(billing\), table `audit_log` \(admin\), bucket `acme-receipts` \(billing\)\. Only the owning service's code/);
    const ctx = { arch: a, files: {} } as never;
    const all = getSystemContext(ctx) as Record<string, unknown>;
    expect(all.ownsData).toEqual([
      { name: "billing.invoices", kind: "table", owner: "billing" },
      { name: "audit_log", kind: "table", owner: "admin" },
      { name: "acme-receipts", kind: "bucket", owner: "billing" },
    ]);
    expect(all.dataOwnedElsewhere).toBe(2);
    const one = getSystemContext(ctx, "services/admin/x.ts", "invoices") as { data: Array<Record<string, unknown>> };
    expect(one.data).toEqual([expect.objectContaining({ name: "billing.invoices", owner: "billing", mayWrite: false })]);
    expect((getSystemContext(ctx, "services/billing/x.ts", "billing.invoices") as typeof one).data[0].mayWrite).toBe(true);
    expect((getSystemContext(ctx, undefined, "nothing") as { data: { owner: unknown } }).data.owner).toBeNull();
  });

  it("says what a change of owners lets through", () => {
    const before = applySystemMap(arch(), MAP, "acme/orders", "acme").arch;
    const moved: SystemMapVersion = {
      ...MAP,
      version: 5,
      data: [
        { name: "orders", kind: "table", owner: "orders" },
        { name: "billing.invoices", kind: "table", owner: "orders" },
        { name: "payments", kind: "table", owner: "billing" },
      ],
    };
    const after = applySystemMap(before, moved, "acme/orders", "acme").arch;
    const ARCH = "voxium/architecture.json";
    const lines = describeRuleChanges({ [ARCH]: JSON.stringify(before) }, { [ARCH]: JSON.stringify(after) }, [ARCH]).join("\n");
    expect(lines).toMatch(/Rule SYS-DATA moves the table billing.invoices from billing to orders, so only orders may write it/);
    expect(lines).toMatch(/Rule SYS-DATA no longer lists the table audit_log, so any service may write it/);
    expect(lines).toMatch(/Rule SYS-DATA now says billing owns the table payments/);
  });
});
