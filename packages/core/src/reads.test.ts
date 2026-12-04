import { describe, expect, it } from "vitest";
import { describeRuleChanges } from "./changes.js";
import { checkArchitecture } from "./check.js";
import { renderAgentRules } from "./generate.js";
import { buildGraphFromFiles } from "./graph.js";
import { modelTables } from "./orm.js";
import { findOrmReads, findReceives, findTableReads } from "./reads.js";
import { validateArchitecture } from "./schema.js";
import { applySystemMap, systemMapErrors, type SystemMapVersion } from "./system.js";
import { getSystemContext } from "./tools.js";
import type { Architecture, Rule } from "./types.js";

const tables = (text: string, file = "q.sql") => findTableReads(file, text).map((r) => r.table);

describe("finding reads of tables in SQL", () => {
  it("reads FROM and JOIN of a SELECT, with lists, aliases and schemas", () => {
    expect(tables("SELECT * FROM orders o JOIN billing.invoices AS i ON i.order_id = o.id LEFT JOIN `audit_log` a ON true;")).toEqual(["orders", "billing.invoices", "audit_log"]);
    expect(tables("select a.x from orders a, customers c, \"Payments\" where a.c = c.id;")).toEqual(["orders", "customers", "payments"]);
    expect(tables("SELECT * FROM orders WHERE id IN (SELECT order_id FROM refunds);")).toEqual(["orders", "refunds"]);
    expect(tables("INSERT INTO archive SELECT * FROM orders;")).toEqual(["orders"]);
    expect(tables("COPY orders TO '/tmp/o.csv';\nCOPY imports FROM '/tmp/i.csv';")).toEqual(["orders"]);
  });

  it("is not fooled by FROM outside a SELECT, imports, comments or prose", () => {
    expect(tables("DELETE FROM orders WHERE id = 1;")).toEqual([]);
    expect(tables('q = "select 1"\n\nfrom orders import Order\n', "a.py")).toEqual([]);
    expect(tables('query = "SELECT id"\nfrom orders import thing', "a.py")).toEqual([]);
    expect(tables("-- SELECT * FROM secret_things;\nSELECT 1;")).toEqual([]);
    expect(tables("const select = (x) => x; const y = from(orders);", "a.ts")).toEqual([]);
    expect(tables("db.select().from(orders)", "a.ts")).toEqual([]);
    expect(tables("SELECT * FROM generate_series(1, 3);")).toEqual([]);
  });

  it("reads SQL in the strings of code, with its line", () => {
    const text = 'const a = 1;\nconst rows = await sql`\n  SELECT id\n  FROM orders\n  WHERE id = ${id}`;\n';
    expect(findTableReads("a.ts", text)).toEqual([{ file: "a.ts", line: 4, table: "orders", op: "FROM" }]);
  });
});

describe("finding reads through ORMs and query builders", () => {
  const prisma = 'model Order {\n  id Int @id\n  @@map("orders")\n}\nmodel Invoice {\n  id Int @id\n}\n';
  const models = modelTables({
    "schema.prisma": prisma,
    "db/schema.ts": 'export const invoices = pgTable("billing_invoices", {});',
    "app/models.py": "class Refund(models.Model):\n    class Meta:\n        db_table = 'refunds'\n",
    "src/order.entity.ts": '@Entity("orders")\nexport class Order {}',
  });
  const reads = (file: string, text: string) => findOrmReads(file, text, models).map((r) => `${r.table}:${r.op}`);

  it("resolves Prisma, Drizzle and TypeORM reads through the models", () => {
    expect(reads("a.ts", "await prisma.order.findMany({}); await prisma.invoice.count();")).toEqual(["orders:order.findMany", "invoice:invoice.count"]);
    expect(reads("a.ts", "await db.select().from(invoices).leftJoin(invoices, eq(a, b));")).toEqual(["billing_invoices:from", "billing_invoices:leftJoin"]);
    expect(reads("a.ts", "await dataSource.getRepository(Order).findOneBy({ id });")).toEqual(["orders:findOneBy"]);
    expect(reads("a.ts", "constructor(private repo: Repository<Order>) {}\nget() { return this.repo.find(); }")).toEqual(["orders:find"]);
  });

  it("reads query builders that name the table, but not a chain that writes", () => {
    expect(reads("a.ts", 'await knex("orders").where({ id }).first();')).toEqual(["orders:where"]);
    expect(reads("a.ts", 'await knex("orders").where({ id }).update({ paid: true });')).toEqual([]);
    expect(reads("a.ts", 'await db.selectFrom("orders").selectAll().execute();')).toEqual(["orders:selectFrom"]);
    expect(reads("a.ts", 'const { data } = await supabase.from("orders").select("*");')).toEqual(["orders:select"]);
  });

  it("reads Django and SQLAlchemy, and GORM by the default table", () => {
    expect(reads("app/views.py", "Refund.objects.filter(paid=True)\nRefund.objects.filter(x=1).update(y=2)")).toEqual(["refunds:objects.filter"]);
    expect(reads("app/views.py", "session.execute(select(Refund))\nsession.get(Refund, 1)")).toEqual(["refunds:select", "refunds:get"]);
    expect(reads("main.go", "db.First(&Order{}, 1)\ndb.Model(&LineItem{}).Where(\"x\").Count(&n)\ndb.Model(&Order{}).Where(\"x\").Update(\"y\", 1)")).toEqual(["orders:First", "line_items:Count"]);
  });
});

describe("finding reads of topics and buckets", () => {
  const got = (text: string, file = "a.ts") => findReceives(file, text).map((r) => `${r.kind}:${r.target}`);

  it("keeps the literals of calls that consume or read", () => {
    expect(got('await consumer.subscribe({ topics: ["orders.created"], fromBeginning: true });')).toEqual(["topic:orders.created"]);
    expect(got('await sqs.send(new ReceiveMessageCommand({ QueueUrl: "https://sqs.eu-west-1.amazonaws.com/1/payments" }));')).toEqual(["topic:https://sqs.eu-west-1.amazonaws.com/1/payments"]);
    expect(got('consumer = KafkaConsumer("orders.created")', "a.py")).toEqual(["topic:orders.created"]);
    expect(got('await s3.send(new GetObjectCommand({ Bucket: "acme-receipts", Key: k }));')).toEqual(["bucket:acme-receipts"]);
    expect(got('await storage.bucket("acme-receipts").file(name).download();')).toEqual(["bucket:acme-receipts"]);
    // A path that starts with "/" is no bucket name.
    expect(got('s3.download_file("acme-receipts", key, "/tmp/x")', "a.py")).toEqual(["bucket:acme-receipts"]);
  });

  it("passes over comments and writes", () => {
    expect(got('// consumer.subscribe({ topic: "orders.created" })')).toEqual([]);
    expect(got('await storage.bucket("acme-receipts").upload(file);')).toEqual([]);
  });
});

const MAP: SystemMapVersion = {
  version: 2,
  services: [
    { name: "orders", repo: "acme/orders" },
    { name: "billing", repo: "acme/billing" },
    { name: "reports", repo: "acme/reports" },
  ],
  contracts: [],
  data: [
    { name: "orders", kind: "table", owner: "orders", readers: ["reports"] },
    { name: "customers", kind: "table", owner: "orders" },
    { name: "orders.created", kind: "topic", owner: "orders", readers: [] },
    { name: "acme-receipts", kind: "bucket", owner: "billing", readers: ["reports"] },
  ],
};

const arch = (): Architecture => ({ version: 1, modules: { app: { paths: ["**"] } }, layers: ["app"], rules: [], exceptions: [] });
const sliceOf = (repo: string) => applySystemMap(arch(), MAP, repo, "acme").arch;
const check = (a: Architecture, files: Record<string, string>, id = "SYS-DATA") => checkArchitecture(a, buildGraphFromFiles(files)).violations.filter((v) => v.ruleId === id);

describe("checking reads against the readers the map lists", () => {
  it("lets only the owner and the readers read, and leaves reads of items without readers alone", () => {
    const billing = sliceOf("acme/billing");
    const code = {
      "src/a.ts": 'export const q = sql`SELECT * FROM orders JOIN customers ON true`;',
      "src/b.ts": 'await consumer.subscribe({ topic: "orders.created" });',
    };
    const found = check(billing, code);
    expect(found.map((v) => v.id).sort()).toEqual(["SYS-DATA:src/a.ts->read:orders", "SYS-DATA:src/b.ts->read:topic:orders.created"]);
    expect(found.find((v) => v.file === "src/a.ts")!.message).toContain("its readers are reports, not billing");
    expect(found.find((v) => v.file === "src/b.ts")!.message).toContain("no other service may read it");
    expect(found[0].fix).toContain("System page");

    const reports = sliceOf("acme/reports");
    expect(check(reports, { ...code, "src/c.ts": 'await s3.send(new GetObjectCommand({ Bucket: "acme-receipts" }));' }).map((v) => v.id)).toEqual(["SYS-DATA:src/b.ts->read:topic:orders.created"]);
    // The owner reads its own data, and has no rule at all when it owns everything it is told about.
    expect(check(sliceOf("acme/orders"), code)).toEqual([]);
  });

  it("judges code in no service by the services that import it, and test files not at all", () => {
    const rule: Rule = {
      id: "DATA01",
      type: "data_ownership",
      tables: [{ name: "orders", owner: "shop", readers: ["reports"] }],
      services: [
        { name: "shop", paths: ["shop/**"] },
        { name: "billing", paths: ["billing/**"] },
      ],
      description: "d",
      rationale: "r",
      severity: "block",
    };
    const a = { ...arch(), rules: [rule] };
    const files = {
      "shop/a.ts": "import '../lib/q';",
      "billing/b.ts": "import '../lib/q';",
      "lib/q.ts": 'export const q = "SELECT id FROM orders";',
      "billing/b.test.ts": 'const q = "SELECT id FROM orders";',
    };
    const found = check(a, files, "DATA01");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ id: "DATA01:lib/q.ts->read:orders", file: "lib/q.ts" });
    expect(found[0].message).toContain("imported by the code of billing");
    expect(found[0].fix).toContain("rule DATA01");
  });
});

describe("readers in the rules and the map", () => {
  const rule = (readers: unknown): Architecture => ({
    ...arch(),
    rules: [{ id: "DATA01", type: "data_ownership", tables: [{ name: "orders", owner: "shop", readers }] as never, services: [{ name: "shop" }], description: "d", rationale: "r", severity: "block" }],
  });

  it("validates readers in a rule", () => {
    const errors = (readers: unknown) => validateArchitecture(rule(readers)).errors.join("\n");
    expect(errors(["reports", "billing"])).toBe("");
    expect(errors([])).toBe("");
    expect(errors(undefined)).toBe("");
    expect(errors("reports")).toMatch(/readers is a list/);
    expect(errors(["shop"])).toMatch(/its owner shop reads it anyway/);
    expect(errors(["a", "a"])).toMatch(/reader a twice/);
    expect(errors(["bad name\n"])).toMatch(/readers is a list/);
  });

  it("validates readers in the map, and carries them into a repository's slice", () => {
    const { version: _, ...map } = MAP;
    expect(systemMapErrors(map)).toEqual([]);
    const bad = { ...map, data: [{ name: "orders", kind: "table", owner: "orders", readers: ["ghost"] }] };
    expect(systemMapErrors(bad)).toEqual(["The table orders: its reader ghost must be a service of the map."]);
    const a = sliceOf("acme/billing");
    const data = a.rules.find((r) => r.id === "SYS-DATA") as Extract<Rule, { type: "data_ownership" }>;
    expect(data.tables).toEqual([
      { name: "orders", owner: "orders", readers: ["reports"] },
      { name: "customers", owner: "orders" },
    ]);
    expect(a.meta?.system?.data?.[0]).toEqual({ name: "orders", kind: "table", owner: "orders", readers: ["reports"] });
    expect(validateArchitecture(a).errors).toEqual([]);
  });

  it("tells agents what they may read, and answers whether a file may read an item", () => {
    const a = sliceOf("acme/billing");
    expect(renderAgentRules(a)).toContain("Reads (SYS-DATA): this repository's services may not read the table `orders` (orders), topic `orders.created` (orders), so get that data from its owner's API or events.");
    expect(renderAgentRules(sliceOf("acme/reports"))).toContain("Reads (SYS-DATA): this repository's services may read the table `orders` (orders), bucket `acme-receipts` (billing); they may not read the topic `orders.created` (orders)");
    const ctx = { arch: a, files: {} } as never;
    const one = getSystemContext(ctx, "src/x.ts", "orders") as { data: Array<Record<string, unknown>> };
    expect(one.data[0]).toMatchObject({ owner: "orders", readers: ["reports"], mayWrite: false, mayRead: false });
    expect(one.data[0].note).toContain("Only orders, reports may read it");
    const free = getSystemContext(ctx, "src/x.ts", "customers") as typeof one;
    expect(free.data[0]).toMatchObject({ mayRead: true });
    expect(free.data[0].readers).toBeUndefined();
  });

  it("says when a change lets more services read", () => {
    const before = rule(["reports"]);
    const ARCH = "voxium/architecture.json";
    const lines = (after: Architecture) => describeRuleChanges({ [ARCH]: JSON.stringify(before) }, { [ARCH]: JSON.stringify(after) }, [ARCH]).join("\n");
    expect(lines(rule(["reports", "billing"]))).toContain("Rule DATA01 lets billing read the table orders");
    expect(lines(rule([]))).toContain("Rule DATA01 no longer lets reports read the table orders");
    expect(lines(rule(undefined))).toContain("Rule DATA01 no longer limits who reads the table orders, so any service may read it");
  });
});
