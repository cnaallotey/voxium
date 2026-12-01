import { describe, expect, it } from "vitest";
import { checkArchitecture } from "./check.js";
import { findUnclearWrites } from "./data.js";
import { buildGraphFromFiles } from "./graph.js";
import { findOrmWrites, modelTables, plural, snake } from "./orm.js";
import { findSends, sameTarget } from "./sends.js";
import { validateArchitecture } from "./schema.js";
import { applySystemMap, type SystemMapVersion } from "./system.js";
import type { Architecture } from "./types.js";

const writes = (files: Record<string, string>, file: string) => findOrmWrites(file, files[file], modelTables(files)).map((w) => `${w.line} ${w.op} ${w.table}`);

describe("writes through ORMs and query builders", () => {
  it("resolves Prisma models through the schema", () => {
    const files = {
      "prisma/schema.prisma": 'model Order {\n  id Int @id\n  @@map("orders")\n}\n\nmodel AuditLog {\n  id Int @id\n}\n',
      "src/a.ts": "await prisma.order.create({ data });\nawait this.db.auditLog.deleteMany();\nawait prisma.order.findMany();\nawait prisma.user.create({});\n",
    };
    expect(writes(files, "src/a.ts")).toEqual(["1 order.create orders", "2 auditLog.deleteMany auditlog"]);
  });

  it("resolves Drizzle tables and TypeORM entities, and reads Knex, Kysely and Supabase by name", () => {
    const files = {
      "src/schema.ts": 'export const orders = pgTable("orders", { id: serial("id") });\n@Entity("invoices")\nexport class Invoice {}\n@Entity()\nexport class OrderItem {}\n',
      "src/a.ts": [
        "await db.insert(orders).values(row);",
        "await db.select().from(orders);",
        "await ds.getRepository(Invoice).save(x);",
        "await manager.update(OrderItem, id, {});",
        'await knex("payments").where({ id }).update({ paid: true });',
        'await db.insertInto("refunds").values(r).execute();',
        'await supabase.from("payouts").upsert(p);',
        'await knex.schema.alterTable("ledgers", (t) => t.string("x"));',
        'const rows = await knex("payments").select("*");',
        "constructor(@InjectRepository(Invoice) private readonly repo: Repository<Invoice>) {}",
        "async remove(id) { await this.repo.delete(id); }",
      ].join("\n"),
    };
    expect(writes(files, "src/a.ts")).toEqual([
      "6 insertInto refunds",
      "8 alterTable ledgers",
      "5 update payments",
      "7 upsert payouts",
      "1 insert orders",
      "3 save invoices",
      "4 update order_item",
      "11 delete invoices",
    ]);
  });

  it("resolves SQLAlchemy and Django models", () => {
    const files = {
      "shop/models.py": 'class Order(models.Model):\n    total = models.IntegerField()\n\nclass Refund(models.Model):\n    class Meta:\n        db_table = "refunds"\n',
      "billing/db.py": 'class Invoice(Base):\n    __tablename__ = "invoices"\n\npayments = Table("payments", metadata)\n',
      "app/views.py": [
        "Order.objects.create(total=1)",
        "Refund.objects.filter(id=1).delete()",
        "session.add(Invoice(id=1))",
        "session.execute(update(payments).values(x=1))",
        "session.query(Invoice).filter_by(id=1).delete()",
        "Order.objects.filter(id=1).first()",
        "d.update(x)",
      ].join("\n"),
    };
    expect(writes(files, "app/views.py")).toEqual(["4 update payments", "3 add invoices", "5 delete invoices", "1 objects.create shop_order", "2 objects.delete refunds"]);
  });

  it("gives GORM structs their own table name, or GORM's", () => {
    const files = {
      "models/order.go": 'package models\n\nfunc (Order) TableName() string { return "shop_orders" }\n',
      "svc/a.go": "db.Create(&models.Order{Total: 1})\ndb.Delete(&Category{}, 3)\ndb.Model(&Box{}).Where(\"id = ?\", 1).Update(\"x\", 2)\ndb.Table(\"ledgers\").Where(\"id = ?\", 1).Updates(m)\ndb.First(&Order{})\n",
    };
    expect(writes(files, "svc/a.go")).toEqual(["4 Updates ledgers", "1 Create shop_orders", "2 Delete categories", "3 Update boxes"]);
    expect([snake("OrderItem"), plural("order_item"), plural("category"), plural("box"), plural("day")]).toEqual(["order_item", "order_items", "categories", "boxes", "days"]);
  });

  it("finds SQL whose table is worked out at run time, and a known table after a worked out schema", () => {
    const text = [
      "db.query(`INSERT INTO ${table} (id) VALUES ($1)`);",
      'cur.execute(f"DELETE FROM {name} WHERE id = 1")',
      'fmt.Sprintf("UPDATE %s SET x = 1", t)',
      'db.query("insert into " + table);',
      "db.query(`INSERT INTO ${schema}.orders VALUES (1)`);",
      "const msg = `update ${count} items`;",
      "// INSERT INTO ${x}",
    ].join("\n");
    const found = findUnclearWrites("src/a.ts", text);
    expect(found.unclear.map((u) => `${u.line} ${u.op}`)).toEqual(["1 INSERT", "2 DELETE", "3 UPDATE", "4 INSERT"]);
    expect(found.writes.map((w) => `${w.line} ${w.op} ${w.table}`)).toEqual(["5 INSERT orders"]);
  });
});

describe("publishing to topics and writing to buckets", () => {
  it("keeps the literals of the calls that publish or write, and no others", () => {
    const text = [
      'await producer.send({ topic: "orders.created", messages: [{ value: "x" }] });',
      'await consumer.subscribe({ topic: "payments.done" });',
      'await pubsub.topic("invoices").publish(data);',
      'const sub = pubsub.topic("refunds").subscription("s");',
      'await sns.send(new PublishCommand({ TopicArn: "arn:aws:sns:eu-west-1:123:alerts", Message: m }));',
      'await s3.send(new PutObjectCommand({ Bucket: "receipts", Key: k }));',
      'await storage.bucket("avatars").upload(path);',
      'const file = storage.bucket("exports").file("a.csv");',
      'channel.sendToQueue("emails", buf);',
      '// producer.send({ topic: "commented" })',
    ].join("\n");
    const found = findSends("src/a.ts", text).map((s) => `${s.line} ${s.kind} ${s.target}`);
    expect(found).toEqual(expect.arrayContaining(["1 topic orders.created", "3 topic invoices", "5 topic arn:aws:sns:eu-west-1:123:alerts", "6 bucket receipts", "7 bucket avatars", "9 topic emails"]));
    expect(found.some((f) => /payments\.done|refunds|exports|commented|bucket.*topic receipts|topic receipts/.test(f))).toBe(false);
    expect(sameTarget("alerts", "arn:aws:sns:eu-west-1:123:alerts")).toBe(true);
    expect(sameTarget("orders", "https://sqs.eu-west-1.amazonaws.com/123/orders")).toBe(true);
    expect(sameTarget("orders", "orders-dlq")).toBe(false);
  });

  it("reads Go and Python producers", () => {
    const go = 'w := &kafka.Writer{Topic: "orders.created"}\nmsg := &sarama.ProducerMessage{Topic: "payments"}\nr := kafka.NewReader(kafka.ReaderConfig{Topic: "refunds"})\nclient.Topic("invoices").Publish(ctx, m)\n';
    expect(findSends("svc/a.go", go).map((s) => `${s.line} ${s.target}`)).toEqual(["1 orders.created", "2 payments", "4 invoices"]);
    const py = 'producer.send("orders.created", value=b"x")\ns3.put_object(Bucket="receipts", Key="k")\nconsumer = KafkaConsumer("payments")\n';
    expect(findSends("app/a.py", py).map((s) => `${s.line} ${s.kind} ${s.target}`)).toEqual(["1 topic orders.created", "1 topic x", "2 bucket receipts", "2 bucket k"]);
  });
});

describe("checking ORM writes, topics and buckets", () => {
  const MAP: SystemMapVersion = {
    version: 2,
    services: [
      { name: "orders", repo: "acme/orders" },
      { name: "billing", repo: "acme/billing" },
    ],
    contracts: [],
    data: [
      { name: "orders", kind: "table", owner: "orders" },
      { name: "invoices", kind: "table", owner: "billing" },
      { name: "orders.created", kind: "topic", owner: "orders" },
      { name: "invoices.paid", kind: "topic", owner: "billing" },
      { name: "receipts", kind: "bucket", owner: "billing" },
    ],
  };
  const arch: Architecture = { version: 1, modules: { app: { paths: ["**"] } }, layers: ["app"], rules: [], exceptions: [] };

  it("gives the rule topics and buckets, and fails another service's, warning on tables it cannot name", () => {
    const a = applySystemMap(arch, MAP, "acme/orders", "acme").arch;
    expect(validateArchitecture(a).errors).toEqual([]);
    expect(a.rules.find((r) => r.id === "SYS-DATA")).toMatchObject({ topics: [{ name: "orders.created", owner: "orders" }, { name: "invoices.paid", owner: "billing" }], buckets: [{ name: "receipts", owner: "billing" }] });
    const files = {
      "prisma/schema.prisma": 'model Invoice {\n  id Int @id\n  @@map("invoices")\n}\n',
      "src/pay.ts": "export const pay = () => prisma.invoice.update({ where: {}, data: {} });\n",
      "src/events.ts": 'export const a = () => producer.send({ topic: "orders.created", messages: [] });\nexport const b = () => producer.send({ topic: "invoices.paid", messages: [] });\n',
      "src/files.ts": 'export const c = () => s3.send(new PutObjectCommand({ Bucket: "receipts", Key: "a" }));\n',
      "src/raw.ts": "export const d = (t: string) => db.query(`DELETE FROM ${t}`);\n",
    };
    const result = checkArchitecture(a, buildGraphFromFiles(files));
    const found = result.violations.filter((v) => v.ruleId === "SYS-DATA");
    expect(found.map((v) => `${v.severity} ${v.id}`).sort()).toEqual([
      "block SYS-DATA:src/events.ts->topic:invoices.paid",
      "block SYS-DATA:src/files.ts->bucket:receipts",
      "block SYS-DATA:src/pay.ts->invoices",
      "warn SYS-DATA:src/raw.ts->?",
    ]);
    expect(found.find((v) => v.file === "src/pay.ts")!.message).toBe("src/pay.ts writes to the table invoices (invoice.update), which the billing service owns in the system map, not orders.");
    expect(found.find((v) => v.file === "src/events.ts")!.message).toBe("src/events.ts publishes to the topic invoices.paid (send), which the billing service owns in the system map, not orders.");
    expect(found.find((v) => v.file === "src/raw.ts")!.message).toMatch(/worked out at run time \(DELETE\), so Voxium cannot tell whether orders owns it/);
  });

  it("fails when a Prisma schema could not be read", () => {
    const a = applySystemMap(arch, MAP, "acme/orders", "acme").arch;
    const found = checkArchitecture(a, buildGraphFromFiles({ "src/a.ts": "export const a = 1;\n" }, { paths: ["src/a.ts", "prisma/schema.prisma"] })).violations;
    expect(found.map((v) => v.id)).toEqual(["SYS-DATA:unread:prisma/schema.prisma"]);
  });
});
