import { describe, expect, it } from "vitest";
import { draftSystemMap, wantForDraft, type RepoSnapshot } from "./system-draft.js";
import { systemMapErrors, type SystemMap } from "./system.js";

const OPENAPI = JSON.stringify({ openapi: "3.0.3", info: { title: "Users", version: "1" }, paths: { "/users": { get: { responses: {} } } } });
const PROTO = `syntax = "proto3";\npackage acme.users.v1;\noption go_package = "github.com/acme/users/gen/go/usersv1;usersv1";\nservice Users { rpc Get (GetRequest) returns (User); }\nmessage GetRequest { string id = 1; }\nmessage User { string id = 1; }\n`;

/** A repository as a draft reads it: every path listed, the files it wants read. */
const repo = (name: string, files: Record<string, string>, more: string[] = []): RepoSnapshot => ({
  repo: name,
  paths: [...Object.keys(files), ...more],
  files: Object.fromEntries(Object.entries(files).filter(([p]) => wantForDraft(p))),
});

const USERS = repo("acme/users", {
  "api/openapi.json": OPENAPI,
  "proto/users.proto": PROTO,
  "package.json": JSON.stringify({ name: "users-service" }),
  "clients/ts/package.json": JSON.stringify({ name: "@acme/users-client" }),
  "node_modules/thing/api/openapi.json": OPENAPI,
  "node_modules/google/protobuf/empty.proto": PROTO,
});
const BILLING = repo("acme/billing", {
  "package.json": JSON.stringify({ name: "billing", dependencies: { "@acme/users-client": "^1.0.0", express: "^4" } }),
  "go.mod": "module github.com/acme/billing\n\ngo 1.22\n\nrequire (\n\tgithub.com/acme/users v1.4.0\n)\n",
});

describe("reading repositories for a draft", () => {
  it("wants manifests, contracts and compose files, and nothing in dependencies or tests", () => {
    expect(["package.json", "svc/a/pyproject.toml", "go.mod", "api/users.proto", "docs/openapi.yaml", "swagger.json", "docker-compose.yml"].every(wantForDraft)).toBe(true);
    expect(["node_modules/x/package.json", "vendor/a.proto", "test/openapi.yaml", "src/index.ts", "config.yaml", "deploy/docker-compose.yml"].some(wantForDraft)).toBe(false);
  });
});

describe("drafting a map", () => {
  it("finds services, contracts, client packages and who uses whom across repositories", () => {
    const { map, evidence } = draftSystemMap([USERS, BILLING], null);
    expect(systemMapErrors(map)).toEqual([]);
    expect(map.services).toEqual([
      { name: "users", repo: "acme/users", clients: ["github.com/acme/users/gen/go/usersv1", "@acme/users-client"] },
      { name: "billing", repo: "acme/billing" },
    ]);
    expect(map.contracts).toEqual([
      { path: "api/openapi.json", service: "users", kind: "openapi", consumers: [{ service: "billing", channel: "http" }] },
      { path: "proto/users.proto", service: "users", kind: "protobuf", consumers: [{ service: "billing", channel: "grpc" }] },
    ]);
    const said = evidence.map((e) => e.text).join("\n");
    expect(said).toMatch(/billing uses users: billing depends on @acme\/users-client, a client of users \(package.json\)/);
    expect(said).not.toMatch(/node_modules/);
    expect(evidence.every((e) => e.repo === "acme/users" || e.repo === "acme/billing")).toBe(true);
  });

  it("finds the services of a repository that holds several, with their folders, and links from docker-compose", () => {
    const mono = repo("acme/platform", {
      "services/orders/package.json": JSON.stringify({ name: "orders" }),
      "services/orders/openapi.yaml": "openapi: 3.0.3\ninfo: { title: Orders, version: '1' }\npaths: {}\n",
      "services/stock/go.mod": "module github.com/acme/platform/stock\n",
      "services/stock/api/stock.proto": PROTO.replace("go_package = \"github.com/acme/users/gen/go/usersv1;usersv1\"", "go_package = \"github.com/acme/platform/stock/gen\""),
      "docker-compose.yml": "services:\n  orders:\n    image: orders\n    depends_on: [stock]\n  stock:\n    image: stock\n",
    }, ["services/stock/Dockerfile"]);
    const { map, evidence } = draftSystemMap([mono], null);
    expect(map.services).toEqual([
      { name: "orders", repo: "acme/platform", paths: ["services/orders/**"] },
      { name: "stock", repo: "acme/platform", paths: ["services/stock/**"], clients: ["github.com/acme/platform/stock/gen"] },
    ]);
    expect(map.contracts.find((c) => c.service === "stock")?.consumers).toEqual([{ service: "orders", channel: "grpc" }]);
    expect(evidence.find((e) => e.text.startsWith("orders uses stock"))?.confidence).toBe("medium");
  });

  it("adds to the map there is, keeping what it has, and never takes a name twice", () => {
    const existing: SystemMap = {
      services: [{ name: "users", repo: "acme/legacy-users", description: "The old one" }, { name: "billing", repo: "acme/billing", description: "Payments" }],
      contracts: [],
    };
    const { map } = draftSystemMap([USERS, BILLING], existing);
    expect(map.services.slice(0, 2)).toEqual([...existing.services.slice(0, 1), { ...existing.services[1] }]);
    expect(map.services.map((s) => s.name)).toEqual(["users", "billing", "users-2"]);
    expect(map.contracts.every((c) => c.service === "users-2")).toBe(true);
    // Drafting again adds nothing new.
    const again = draftSystemMap([USERS, BILLING], map);
    expect(again.map).toEqual(map);
  });

  it("says when a use cannot be recorded because the service used has no contract", () => {
    const lib = repo("acme/ledger", { "sdk/package.json": JSON.stringify({ name: "@acme/ledger-sdk" }) });
    const app = repo("acme/shop", { "package.json": JSON.stringify({ dependencies: { "@acme/ledger-sdk": "1" } }) });
    const { map, evidence } = draftSystemMap([lib, app], null);
    expect(map.services.find((s) => s.name === "ledger")?.clients).toEqual(["@acme/ledger-sdk"]);
    expect(evidence.map((e) => e.text).join()).toMatch(/shop depends on @acme\/ledger-sdk, a client of ledger \(package.json\), but ledger has no contract in the map yet/);
  });

  it("ignores files that only look like contracts", () => {
    const r = repo("acme/tools", { "openapi-config.yaml": "generatorName: typescript\n", "types.proto": "syntax = \"proto3\";\nmessage A { string x = 1; }\n" });
    expect(draftSystemMap([r], null).map.contracts).toEqual([]);
  });
});

describe("drafting who owns each table", () => {
  it("gives a table to the one service whose SQL files create it, and leaves a shared one to a person", () => {
    const mono = repo("acme/mono", {
      "services/orders/package.json": JSON.stringify({ name: "orders" }),
      "services/orders/migrations/001.sql": "CREATE TABLE orders (id int);\nCREATE TABLE IF NOT EXISTS order_items (id int);\nCREATE TABLE shared_things (id int);\n",
      "services/billing/package.json": JSON.stringify({ name: "billing" }),
      "services/billing/db/schema.sql": 'CREATE TABLE "invoices" (id int);\nCREATE TABLE shared_things (id int);\nINSERT INTO orders VALUES (1);\n',
      "services/billing/tests/fixture.sql": "CREATE TABLE test_only (id int);\n",
    });
    const { map, evidence } = draftSystemMap([mono], null);
    expect(systemMapErrors(map)).toEqual([]);
    expect(map.data).toEqual([
      { name: "orders", kind: "table", owner: "orders" },
      { name: "order_items", kind: "table", owner: "orders" },
      { name: "invoices", kind: "table", owner: "billing" },
    ]);
    const said = evidence.map((e) => e.text).join("\n");
    expect(said).toMatch(/Says orders owns the table orders: services\/orders\/migrations\/001.sql creates it/);
    expect(said).toMatch(/The table shared_things is created by orders and billing, so its owner is left for you to pick/);
    // A table the map has keeps its owner.
    const again = draftSystemMap([mono], { ...map, data: [{ name: "public.orders", kind: "table", owner: "billing" }] });
    expect(again.map.data?.find((d) => d.name.endsWith("orders"))).toEqual({ name: "public.orders", kind: "table", owner: "billing" });
  });
});
