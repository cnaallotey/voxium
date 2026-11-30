import { describe, expect, it } from "vitest";
import { describeRuleChanges } from "./changes.js";
import { validateArchitecture } from "./schema.js";
import { contractLabel, contractsOf, diffContract, findContractChanges, isContractLabel, MAX_CONTRACT_BYTES, type ContractDef } from "./contracts.js";

const api = (paths: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ openapi: "3.0.3", info: { title: "t", version: "1" }, paths, ...extra });
const user = (props: Record<string, unknown>, required: string[] = ["id"]) => ({ type: "object", required, properties: props });
const ok = (schema: unknown) => ({ "200": { description: "ok", content: { "application/json": { schema } } } });
const openapi: ContractDef = { path: "api/openapi.json" };
const proto: ContractDef = { path: "proto/user.proto" };

const BASE = api({
  "/users/{id}": {
    get: {
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
      responses: ok(user({ id: { type: "string" }, status: { type: "string", enum: ["active", "banned"] } })),
    },
  },
  "/users": {
    post: {
      requestBody: { required: true, content: { "application/json": { schema: user({ name: { type: "string", maxLength: 100 } }, ["name"]) } } },
      responses: ok(user({ id: { type: "string" } })),
    },
  },
});

describe("OpenAPI", () => {
  it("passes a change that only adds", () => {
    const next = JSON.parse(BASE);
    next.paths["/users/{id}"].get.responses["200"].content["application/json"].schema.properties.email = { type: "string" };
    next.paths["/users/{id}"].get.parameters.push({ name: "fields", in: "query", schema: { type: "string" } });
    next.paths["/teams"] = { get: { responses: ok({ type: "array" }) } };
    const d = diffContract(openapi, BASE, JSON.stringify(next));
    expect(d.breaking).toEqual([]);
    expect(d.additive.join("\n")).toMatch(/Adds GET \/teams/);
    expect(d.additive.join("\n")).toMatch(/field email: added/);
  });

  it("flags a removed operation, a removed response field and a new required parameter", () => {
    const next = JSON.parse(BASE);
    delete next.paths["/users"];
    delete next.paths["/users/{id}"].get.responses["200"].content["application/json"].schema.properties.status;
    next.paths["/users/{id}"].get.parameters.push({ name: "tenant", in: "query", required: true, schema: { type: "string" } });
    const d = diffContract(openapi, BASE, JSON.stringify(next)).breaking.join("\n");
    expect(d).toMatch(/Removes POST \/users/);
    expect(d).toMatch(/field status: removed/);
    expect(d).toMatch(/adds the required query parameter tenant/);
  });

  it("flags a new enum value in a response, a type change and a tighter request limit", () => {
    const next = JSON.parse(BASE);
    const props = next.paths["/users/{id}"].get.responses["200"].content["application/json"].schema.properties;
    props.status.enum.push("deleted");
    props.id.type = "integer";
    next.paths["/users"].post.requestBody.content["application/json"].schema.properties.name.maxLength = 50;
    const d = diffContract(openapi, BASE, JSON.stringify(next)).breaking.join("\n");
    expect(d).toMatch(/can return values it did not before \("deleted"\)/);
    expect(d).toMatch(/changes the type from string to integer/);
    expect(d).toMatch(/tightens maxLength to 50/);
  });

  it("treats a renamed path parameter as the same operation", () => {
    const next = BASE.replace(/\{id\}/g, "{userId}").replace('"name":"id"', '"name":"userId"');
    const d = diffContract(openapi, BASE, next);
    expect(d.breaking.filter((b) => /Removes/.test(b))).toEqual([]);
  });

  it("follows $refs and reads YAML", () => {
    const yamlBefore = [
      "openapi: 3.1.0",
      "info: { title: t, version: '1' }",
      "paths:",
      "  /pets:",
      "    get:",
      "      responses:",
      "        '200':",
      "          description: ok",
      "          content:",
      "            application/json:",
      "              schema: { $ref: '#/components/schemas/Pet' }",
      "components:",
      "  schemas:",
      "    Pet:",
      "      type: object",
      "      required: [name]",
      "      properties:",
      "        name: { type: string }",
      "        tag: { type: string }",
    ].join("\n");
    const yamlAfter = yamlBefore.replace("        tag: { type: string }\n", "").replace(/\n {8}tag: \{ type: string \}$/, "");
    const def = { path: "openapi.yaml" };
    expect(diffContract(def, yamlBefore, yamlAfter).breaking.join("\n")).toMatch(/field tag: removed/);
    expect(diffContract(def, yamlBefore, yamlBefore + "\n        nick: { type: string }").breaking).toEqual([]);
  });

  it("reads Swagger 2 body parameters", () => {
    const before = JSON.stringify({
      swagger: "2.0",
      paths: { "/a": { post: { parameters: [{ in: "body", name: "b", schema: { type: "object", properties: { x: { type: "string" } } } }], responses: { "200": { description: "ok" } } } } },
    });
    const after = before.replace('"properties":{"x":{"type":"string"}}', '"required":["y"],"properties":{"x":{"type":"string"},"y":{"type":"string"}}');
    expect(diffContract(openapi, before, after).breaking.join("\n")).toMatch(/field y: added as required/);
  });

  it("counts what it cannot read or compare as breaking", () => {
    expect(diffContract(openapi, BASE, "{ not json").breaking[0]).toMatch(/Cannot be compared/);
    expect(diffContract(openapi, BASE, null).breaking).toEqual(["Removes the contract file."]);
    expect(diffContract(openapi, null, BASE).breaking).toEqual([]);
    expect(diffContract(openapi, BASE, JSON.stringify({ openapi: "3.0.0", paths: { "/x": { get: { responses: ok({ $ref: "other.json#/A" }) } } } })).breaking.join()).toMatch(/Cannot be compared|Removes/);
    expect(diffContract(openapi, BASE, " ".repeat(MAX_CONTRACT_BYTES + 1) + "{}").breaking[0]).toMatch(/larger than/);
    const next = JSON.parse(BASE);
    next.paths["/users/{id}"].get.responses["200"].content["application/json"].schema = { oneOf: [{ type: "string" }, { type: "object" }] };
    expect(diffContract(openapi, BASE, JSON.stringify(next)).breaking.join()).toMatch(/oneOf/);
  });

  it("caps YAML alias expansion", () => {
    const bomb = ["openapi: 3.0.0", "a: &a [x,x,x,x,x,x,x,x,x,x]", ...Array.from({ length: 60 }, (_, i) => `k${i}: [*a,*a,*a,*a]`), "paths: {}"].join("\n");
    expect(diffContract({ path: "o.yaml" }, "openapi: 3.0.0\npaths: {}", bomb).breaking[0]).toMatch(/Cannot be compared/);
  });

  it("survives a schema that refers to itself", () => {
    const tree = (extra: Record<string, unknown>) =>
      api({ "/t": { get: { responses: ok({ $ref: "#/components/schemas/Node" }) } } }, { components: { schemas: { Node: { type: "object", properties: { kids: { type: "array", items: { $ref: "#/components/schemas/Node" } }, ...extra } } } } });
    const d = diffContract(openapi, tree({ v: { type: "string" } }), tree({}));
    expect(d.breaking.join()).toMatch(/field v: removed/);
    const wide = (extra: Record<string, unknown>) =>
      api({ "/t": { get: { responses: ok({ $ref: "#/components/schemas/N" }) } } }, {
        components: { schemas: { N: { type: "object", properties: { a: { $ref: "#/components/schemas/N" }, b: { $ref: "#/components/schemas/N" }, c: { $ref: "#/components/schemas/N" }, ...extra } } } },
      });
    expect(diffContract(openapi, wide({}), wide({ d: { type: "string" } })).breaking).toEqual([]);
  });

  it("keeps names from the file to one plain line", () => {
    const evil = api({ "/x\u001b[31m\n::error::boom": { get: { responses: ok({ type: "string" }) } } });
    const d = diffContract(openapi, evil, api({}));
    expect(d.breaking[0]).not.toMatch(/[\n\u001b]/);
  });
});

describe("protobuf", () => {
  const BEFORE = `
    syntax = "proto3";
    package acme.users.v1;
    import "google/protobuf/timestamp.proto";
    option go_package = "x";
    // a comment
    message User {
      string id = 1;
      string name = 2 [deprecated = true];
      repeated string tags = 3;
      map<string, int64> counts = 4;
      oneof contact { string email = 5; string phone = 6; }
      message Address { string city = 1; }
      reserved 9, 10;
    }
    enum Status { STATUS_UNSPECIFIED = 0; ACTIVE = 1; BANNED = 2; }
    service Users {
      rpc Get (GetRequest) returns (User);
      rpc Watch (GetRequest) returns (stream User) { option deprecated = true; }
    }
    message GetRequest { string id = 1; }
  `;

  it("passes added fields, values, messages and rpcs", () => {
    const after = BEFORE.replace("reserved 9, 10;", "reserved 9, 10; int32 age = 11;").replace("BANNED = 2;", "BANNED = 2; DELETED = 3;").replace("rpc Get", "rpc List (GetRequest) returns (User); rpc Get");
    const d = diffContract(proto, BEFORE, after);
    expect(d.breaking).toEqual([]);
    expect(d.additive.length).toBe(3);
  });

  it("flags removed, renamed, retyped and moved fields", () => {
    const after = BEFORE.replace("string id = 1;\n      string name", "int64 id = 1;\n      string full_name").replace("repeated string tags = 3;", "").replace("oneof contact { string email = 5; string phone = 6; }", "string email = 5; oneof contact { string phone = 6; }");
    const d = diffContract(proto, BEFORE, after).breaking.join("\n");
    expect(d).toMatch(/field id = 1: type changed from string to int64/);
    expect(d).toMatch(/field name = 2: renamed to full_name/);
    expect(d).toMatch(/field tags = 3: removed/);
    expect(d).toMatch(/field email = 5: moves out of its oneof/);
  });

  it("flags removed enum values, rpcs and changed streaming", () => {
    const after = BEFORE.replace(" BANNED = 2;", "").replace("returns (stream User)", "returns (User)").replace("rpc Get (GetRequest) returns (User);", "");
    const d = diffContract(proto, BEFORE, after).breaking.join("\n");
    expect(d).toMatch(/Enum Status: removes BANNED = 2/);
    expect(d).toMatch(/Service Users: removes Get/);
    expect(d).toMatch(/Watch: changes from GetRequest -> stream User to GetRequest -> User/);
  });

  it("flags a changed package and refuses what it does not know", () => {
    expect(diffContract(proto, BEFORE, BEFORE.replace("acme.users.v1", "acme.users.v2")).breaking.join()).toMatch(/package/);
    expect(diffContract(proto, BEFORE, BEFORE + "\nextend User { string x = 100; }").breaking[0]).toMatch(/Cannot be compared/);
    expect(diffContract(proto, BEFORE, BEFORE.replace("message GetRequest {", "message GetRequest { /* open")).breaking[0]).toMatch(/Cannot be compared/);
    expect(diffContract(proto, BEFORE, BEFORE.replace("string id = 1; }", "string id = 1; string x = 1; }")).breaking[0]).toMatch(/used twice/);
  });

  it("keeps nested messages apart", () => {
    const after = BEFORE.replace("message Address { string city = 1; }", "message Address { string town = 1; }");
    expect(diffContract(proto, BEFORE, after).breaking.join()).toMatch(/User\.Address, field city = 1: renamed to town/);
  });
});

describe("JSON Schema", () => {
  it("judges from the side of the reader", () => {
    const def = { path: "schemas/event.json" };
    const before = JSON.stringify({ type: "object", required: ["id"], properties: { id: { type: "string" }, n: { type: "integer" } } });
    expect(diffContract(def, before, before.replace('"required":["id"]', '"required":[]')).breaking.join()).toMatch(/no longer always present/);
    expect(diffContract(def, before, before.replace('"n":{"type":"integer"}', '"n":{"type":"integer"},"m":{"type":"string"}')).breaking).toEqual([]);
  });
});

describe("finding contract changes in a pull request", () => {
  const defs = [openapi];
  const next = JSON.parse(BASE);
  delete next.paths["/users"];
  const broken = JSON.stringify(next);

  it("labels a breaking change against the point the branch started from", () => {
    expect(findContractChanges(defs, { [openapi.path]: BASE }, { [openapi.path]: BASE }, { [openapi.path]: broken })).toEqual([contractLabel(openapi.path)]);
    expect(isContractLabel(contractLabel(openapi.path))).toBe(true);
  });

  it("ignores a file the branch did not change, or that already matches the base", () => {
    expect(findContractChanges(defs, { [openapi.path]: broken }, { [openapi.path]: BASE }, { [openapi.path]: BASE })).toEqual([]);
    expect(findContractChanges(defs, { [openapi.path]: broken }, { [openapi.path]: BASE }, { [openapi.path]: broken })).toEqual([]);
  });

  it("labels a deleted contract, not a new one", () => {
    expect(findContractChanges(defs, { [openapi.path]: BASE }, { [openapi.path]: BASE }, {})).toEqual([contractLabel(openapi.path)]);
    expect(findContractChanges(defs, {}, {}, { [openapi.path]: BASE })).toEqual([]);
  });

  it("reads the list from rules that parse", () => {
    expect(contractsOf(JSON.stringify({ contracts: [{ path: "a.proto" }, { nope: 1 }, "x"] }))).toEqual([{ path: "a.proto" }]);
    expect(contractsOf("{bad")).toEqual([]);
    expect(contractsOf(null)).toEqual([]);
  });
});

describe("declaring contracts", () => {
  const arch = (contracts: unknown) => ({
    version: 1,
    modules: { api: { paths: ["src/api/**"] } },
    layers: ["api"],
    rules: [],
    exceptions: [],
    contracts,
  });

  it("accepts paths in the repository with an owner module and consumers", () => {
    expect(validateArchitecture(arch([{ path: "api/openapi.yaml", kind: "openapi", owner: "api", consumers: ["web app", "billing team"] }])).errors).toEqual([]);
  });

  it("refuses paths that leave the repository, protected files, duplicates and bad fields", () => {
    for (const bad of ["../x.json", "/etc/passwd", "a//b.json", "a\\b.json", "./a.json", "voxium/architecture.json", "a\nb.json", "x".repeat(301)]) {
      expect(validateArchitecture(arch([{ path: bad }])).ok, bad).toBe(false);
    }
    expect(validateArchitecture(arch([{ path: "a.proto" }, { path: "a.proto" }])).errors.join()).toMatch(/listed twice/);
    expect(validateArchitecture(arch([{ path: "a.proto", kind: "graphql" }])).ok).toBe(false);
    expect(validateArchitecture(arch([{ path: "a.proto", owner: "nope" }])).ok).toBe(false);
    expect(validateArchitecture(arch([{ path: "a.proto", consumers: ["ok", "bad\u0007"] }])).ok).toBe(false);
    expect(validateArchitecture(arch(Array.from({ length: 21 }, (_, i) => ({ path: `c${i}.proto` })))).ok).toBe(false);
    expect(validateArchitecture(arch("api.json")).ok).toBe(false);
  });

  it("never reads a path the rules could not have listed", () => {
    expect(contractsOf(JSON.stringify({ contracts: [{ path: "../../secret" }, { path: "voxium/baseline.json" }, { path: "ok.proto" }] }))).toEqual([{ path: "ok.proto" }]);
  });
});

describe("describing a contract change to the approver", () => {
  const ARCH_PATH = "voxium/architecture.json";
  const base = { [ARCH_PATH]: JSON.stringify({ contracts: [{ path: openapi.path, consumers: ["the web app"] }] }) };

  it("says who uses it and what breaks", () => {
    const next = JSON.parse(BASE);
    delete next.paths["/users"];
    const lines = describeRuleChanges({ ...base, [openapi.path]: BASE }, { [openapi.path]: JSON.stringify(next) }, [contractLabel(openapi.path)]);
    expect(lines[0]).toMatch(/contract api\/openapi\.json \(used by the web app\) that can break/);
    expect(lines.join("\n")).toMatch(/Removes POST \/users/);
  });

  it("says when the rules stop protecting a contract", () => {
    const rules = { version: 1, modules: { a: { paths: ["a/**"] } }, layers: ["a"], rules: [], exceptions: [] };
    const lines = describeRuleChanges(
      { [ARCH_PATH]: JSON.stringify({ ...rules, contracts: [{ path: "a.proto" }] }) },
      { [ARCH_PATH]: JSON.stringify(rules) },
      [ARCH_PATH],
    );
    expect(lines.join("\n")).toMatch(/Stops protecting the contract a\.proto/);
  });
});
