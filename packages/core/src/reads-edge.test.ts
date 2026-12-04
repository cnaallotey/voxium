import { describe, expect, it } from "vitest";
import { changeCoupling } from "./coupling.js";
import { findOrmReads, findReceives, findTableReads } from "./reads.js";
import type { Architecture } from "./types.js";

/* Cases an attack on the read finders and change coupling found: slow inputs, missed reads and false ones. */

const models = new Map([["orders", "orders"]]);
const tables = (text: string, file = "q.sql") => findTableReads(file, text).map((r) => r.table);
const orm = (text: string, file = "a.js") => findOrmReads(file, text, models).map((r) => r.table);
const receives = (text: string, file = "a.js") => findReceives(file, text).map((r) => r.target);

describe("finding reads", () => {
  it("stays linear on a file of one long line", () => {
    const start = performance.now();
    findTableReads("a.js", "select ".repeat(100_000));
    findReceives("a.js", 'subscribe("t")'.repeat(30_000));
    findOrmReads("a.js", 'knex("orders").first()'.repeat(20_000), models);
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it("reads a chain that is followed by a write on the next line, and not one that writes", () => {
    expect(orm('knex("orders").where({ id }).first()\nawait knex("audit").insert(x)')).toEqual(["orders"]);
    expect(orm('db.Table("orders").Where("id = ?", 1).First(&o)\ndb.Save(&a)', "a.go")).toEqual(["orders"]);
    expect(orm('knex("orders")\n  .where({ id })\n  .update({ paid: true })')).toEqual([]);
  });

  it("does not take calls that are no queries, or columns in SQL functions, for tables", () => {
    expect(orm('fetch("orders").then((r) => r)\ncy.get("orders").first()\nt("orders").count()\nconst x = Array.from(orders)')).toEqual([]);
    expect(tables("select extract(year from created_at), trim(both ' ' from name) from orders")).toEqual(["orders"]);
    expect(tables("SELECT (price * qty) AS total FROM orders")).toEqual(["orders"]);
  });

  it("takes the named or top-level literals of a call, not those of what is passed to it", () => {
    expect(receives('consume("orders", (m) => log("processed"))')).toEqual(["orders"]);
    expect(receives('consumer.subscribe(["orders", "refunds"])', "a.py")).toEqual(["orders", "refunds"]);
    expect(receives('s3.getObject({ Bucket: "media", Key: "a.png" })')).toEqual(["media"]);
  });
});

describe("change coupling noise", () => {
  it("leaves out Voxium's own folder only at the root", () => {
    const arch = { version: 1, modules: {}, layers: [], rules: [], exceptions: [] } as unknown as Architecture;
    const nested = Array.from({ length: 3 }, () => ["src/voxium/core.ts", "src/b.ts"]);
    const root = Array.from({ length: 3 }, () => ["voxium/architecture.json", "src/b.ts", ".github/workflows/x.yml"]);
    expect(changeCoupling(nested, arch, null).files).toHaveLength(1);
    expect(changeCoupling(root, arch, null).files).toEqual([]);
  });
});
