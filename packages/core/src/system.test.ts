import { describe, expect, it } from "vitest";
import { describeRuleChanges } from "./changes.js";
import { renderAgentRules } from "./generate.js";
import { validateArchitecture } from "./schema.js";
import { applySystemMap, inSystemMap, systemMapErrors, systemSlice, type SystemMapVersion } from "./system.js";
import type { Architecture } from "./types.js";

const MAP: SystemMapVersion = {
  version: 3,
  services: [
    { name: "users", repo: "acme/users", description: "Accounts and profiles" },
    { name: "billing", repo: "acme/billing" },
    { name: "web", repo: "acme/web" },
  ],
  contracts: [
    { path: "api/openapi.yaml", service: "users", consumers: [{ service: "billing", channel: "http" }, { service: "web", channel: "http" }] },
    { path: "proto/users.proto", service: "users", kind: "protobuf", consumers: [{ service: "billing", channel: "grpc" }] },
    { path: "events/invoice.json", service: "billing", kind: "jsonschema", consumers: [] },
  ],
};

const arch = (extra: Partial<Architecture> = {}): Architecture => ({
  version: 1,
  modules: { api: { paths: ["src/api/**"] } },
  layers: ["api"],
  rules: [],
  exceptions: [],
  ...extra,
});

describe("the system map", () => {
  it("accepts a valid map", () => {
    expect(systemMapErrors({ services: MAP.services, contracts: MAP.contracts })).toEqual([]);
  });

  it("names what is wrong", () => {
    const errs = (m: unknown) => systemMapErrors(m).join("\n");
    expect(errs({ services: [{ name: "a", repo: "x" }], contracts: [] })).toMatch(/owner\/name/);
    expect(errs({ services: [{ name: "-a", repo: "o/a" }], contracts: [] })).toMatch(/needs a name/);
    expect(errs({ services: [{ name: "a", repo: "o/a" }, { name: "a", repo: "o/b" }], contracts: [] })).toMatch(/listed twice/);
    expect(errs({ services: [{ name: "a", repo: "o/a" }], contracts: [{ path: "x.proto", service: "b", consumers: [] }] })).toMatch(/must be a service of the map/);
    expect(errs({ services: [{ name: "a", repo: "o/a" }], contracts: [{ path: "../x.proto", service: "a", consumers: [] }] })).toMatch(/without/);
    expect(errs({ services: [{ name: "a", repo: "o/a" }], contracts: [{ path: "x.proto", service: "a", consumers: [{ service: "a", channel: "http" }] }] })).toMatch(/serves it/);
    expect(errs({ services: [{ name: "a", repo: "o/a" }, { name: "b", repo: "o/b" }], contracts: [{ path: "x.proto", service: "a", consumers: [{ service: "b", channel: "smoke" }] }] })).toMatch(/over http, grpc, event/);
    expect(errs({ services: [{ name: "a", repo: "o/a", description: "two\nlines" }], contracts: [] })).toMatch(/one line/);
    expect(errs({ services: [], contracts: [], extra: 1 })).toMatch(/only services, contracts, data and communication/);
    expect(errs({ services: [{ name: "a", repo: "o/a", description: "x".repeat(300) }], contracts: Array.from({ length: 200 }, (_, i) => ({ path: `${"p".repeat(290)}${i}.proto`, service: "a", consumers: [] })) })).toMatch(/can hold at most 20/);
    expect(errs({ services: [{ name: "a", repo: "o/a", description: "x".repeat(300) }], contracts: Array.from({ length: 199 }, (_, i) => ({ path: `${"p".repeat(290)}${i}.proto`, service: "a", consumers: [] })).concat(Array.from({ length: 1 }, () => ({ path: "x".repeat(300), service: "a", consumers: [] }))), pad: "y".repeat(256_000) })).toMatch(/at most 256000/);
  });

  it("slices out what one repository serves, whatever the case of its name, naming no other repository", () => {
    const s = systemSlice(MAP, "Acme/Users");
    expect(s.services).toEqual(["users"]);
    expect(s.contracts).toEqual([
      { path: "api/openapi.yaml", consumers: [{ service: "billing", channel: "http" }, { service: "web", channel: "http" }], system: { version: 3 } },
      { path: "proto/users.proto", kind: "protobuf", consumers: [{ service: "billing", channel: "grpc" }], system: { version: 3 } },
    ]);
    expect(inSystemMap(MAP, "acme/web")).toBe(true);
    expect(inSystemMap(MAP, "acme/other")).toBe(false);
  });
});

describe("applying the map to a repository", () => {
  it("adds the repository's contracts and services, and is the same when applied again", () => {
    const { arch: a, conflicts } = applySystemMap(arch(), MAP, "acme/users", "acme");
    expect(conflicts).toEqual([]);
    expect(validateArchitecture(a).ok).toBe(true);
    expect(a.contracts?.map((c) => c.path)).toEqual(["api/openapi.yaml", "proto/users.proto"]);
    expect(a.meta?.system).toEqual({ org: "acme", version: 3, services: ["users"] });
    expect(applySystemMap(a, MAP, "acme/users", "acme").arch).toEqual(a);
  });

  it("keeps the repository's own contracts and owners, and drops what the map dropped", () => {
    const own = { path: "internal/admin.proto" };
    const first = applySystemMap(arch({ contracts: [own] }), MAP, "acme/users", "acme").arch;
    first.contracts![1] = { ...first.contracts![1], owner: "api" };
    const next: SystemMapVersion = { ...MAP, version: 4, contracts: MAP.contracts.filter((c) => c.path !== "proto/users.proto").map((c) => (c.path === "api/openapi.yaml" ? { ...c, consumers: [{ service: "web", channel: "http" as const }] } : c)) };
    const second = applySystemMap(first, next, "acme/users", "acme").arch;
    expect(second.contracts).toEqual([own, { path: "api/openapi.yaml", consumers: [{ service: "web", channel: "http" }], system: { version: 4 }, owner: "api" }]);
    expect(second.meta?.system?.version).toBe(4);
  });

  it("gives a consumer repository its services, what they use, and no contracts", () => {
    const { arch: a } = applySystemMap(arch(), MAP, "acme/web", "acme");
    expect(a.contracts).toBeUndefined();
    expect(a.meta?.system).toEqual({ org: "acme", version: 3, services: ["web"], uses: [{ service: "users", channels: ["http"] }] });
  });

  it("refuses, changing nothing, when the repository lists one of the map's contracts on its own", () => {
    const before = arch({ contracts: [{ path: "api/openapi.yaml", consumers: ["mobile app"] }] });
    const { arch: a, conflicts } = applySystemMap(before, MAP, "acme/users", "acme");
    expect(conflicts[0]).toMatch(/lists the contract api\/openapi.yaml on its own/);
    expect(a).toBe(before);
  });

  it("refuses an invalid map or version", () => {
    expect(applySystemMap(arch(), { ...MAP, version: 0 }, "acme/users", "acme").conflicts.join()).toMatch(/whole number/);
    expect(applySystemMap(arch(), { ...MAP, services: [] }, "acme/users", "acme").conflicts.length).toBeGreaterThan(0);
  });
});

describe("structured consumers and meta.system in the rules", () => {
  it("are validated", () => {
    expect(validateArchitecture(arch({ contracts: [{ path: "a.proto", consumers: [{ service: "b", repo: "o/b", channel: "grpc" }, "people"] }] })).errors).toEqual([]);
    expect(validateArchitecture(arch({ contracts: [{ path: "a.proto", consumers: [{ service: "b", repo: "../b" }] }] })).ok).toBe(false);
    expect(validateArchitecture(arch({ contracts: [{ path: "a.proto", consumers: [{ service: "b", evil: 1 } as never] }] })).ok).toBe(false);
    expect(validateArchitecture(arch({ contracts: [{ path: "a.proto", system: { version: 0 } }] })).ok).toBe(false);
    expect(validateArchitecture(arch({ meta: { system: { org: "acme", version: 1, services: ["a", "a"] } } })).ok).toBe(false);
    expect(validateArchitecture(arch({ meta: { system: { org: "acme", version: 1, services: ["a"] } } })).ok).toBe(true);
  });

  it("are described to the approver", () => {
    const ARCH = "voxium/architecture.json";
    const before = applySystemMap(arch(), MAP, "acme/users", "acme").arch;
    const next: SystemMapVersion = { ...MAP, version: 4, contracts: MAP.contracts.map((c) => (c.path === "api/openapi.yaml" ? { ...c, consumers: [{ service: "web", channel: "http" as const }] } : c)) };
    const after = applySystemMap(before, next, "acme/users", "acme").arch;
    const lines = describeRuleChanges({ [ARCH]: JSON.stringify(before) }, { [ARCH]: JSON.stringify(after) }, [ARCH]).join("\n");
    expect(lines).toMatch(/The contract api\/openapi.yaml is no longer used by billing over http/);
    expect(lines).toMatch(/Takes its part of the system map from version 4 of acme, as users/);
    expect(lines).not.toMatch(/Changes meta/);
    const fresh = describeRuleChanges({ [ARCH]: JSON.stringify(arch()) }, { [ARCH]: JSON.stringify(before) }, [ARCH]).join("\n");
    expect(fresh).toMatch(/Protects the contract proto\/users.proto, used by billing over grpc/);
  });

  it("reach coding agents through the rules block", () => {
    const block = renderAgentRules(applySystemMap(arch(), MAP, "acme/users", "acme").arch);
    expect(block).toMatch(/This repository is `users` in the system map of acme/);
    expect(block).toMatch(/`api\/openapi.yaml`, used by billing over http, web over http/);
    expect(renderAgentRules(arch())).not.toMatch(/contracts other services/);
  });
});

describe("calls between services through client packages", () => {
  const WITH_CLIENTS: SystemMapVersion = {
    ...MAP,
    services: [
      { name: "users", repo: "acme/users", clients: ["@acme/users-client", "github.com/acme/users/gen/go"] },
      { name: "billing", repo: "acme/billing", clients: ["@acme/billing-client"] },
      { name: "web", repo: "acme/web" },
      { name: "ledger", repo: "acme/ledger", clients: ["acme_ledger_client"] },
    ],
  };

  it("forbids the clients of the services a repository does not use", () => {
    // billing uses users' API, so it may import users' client; ledger's is forbidden.
    const rule = systemSlice(WITH_CLIENTS, "acme/billing").rules[0];
    expect(rule).toMatchObject({ id: "SYS-CALLS", type: "deny_external", module: "*", packages: ["acme_ledger_client"], severity: "block", system: { version: 3, services: { acme_ledger_client: "ledger" } } });
    expect(rule.description).toBe("billing only calls the services the system map lists it as using: users.");
    // users uses nothing, so every other client is forbidden, but never its own.
    const users = systemSlice(WITH_CLIENTS, "acme/users").rules[0];
    expect((users as { packages: string[] }).packages).toEqual(["@acme/billing-client", "acme_ledger_client"]);
    expect(users.description).toBe("users calls no other service in the system map.");
    expect(systemSlice(WITH_CLIENTS, "acme/other").rules).toEqual([]);
  });

  it("is applied, kept in its place, and removed when nothing is left to forbid", () => {
    const base = arch({ rules: [{ id: "L1", type: "no_cycles", severity: "block", description: "d", rationale: "r" }] });
    const first = applySystemMap(base, WITH_CLIENTS, "acme/billing", "acme");
    expect(first.conflicts).toEqual([]);
    expect(first.arch.rules.map((r) => r.id)).toEqual(["L1", "SYS-CALLS", "SYS-URLS"]);
    const moved = { ...first.arch, rules: [first.arch.rules[1], first.arch.rules[0], first.arch.rules[2]] };
    const next = { ...WITH_CLIENTS, version: 4, services: WITH_CLIENTS.services.map((s) => (s.name === "ledger" ? { ...s, clients: ["acme_ledger_client", "acme_ledger_v2"] } : s)) };
    const second = applySystemMap(moved, next, "acme/billing", "acme").arch;
    expect(second.rules.map((r) => r.id)).toEqual(["SYS-CALLS", "L1", "SYS-URLS"]);
    expect((second.rules[0] as { packages: string[] }).packages).toEqual(["acme_ledger_client", "acme_ledger_v2"]);
    const none = { ...next, version: 5, services: next.services.map((s) => ({ ...s, clients: undefined })) };
    expect(applySystemMap(second, none, "acme/billing", "acme").arch.rules.map((r) => r.id)).toEqual(["L1", "SYS-URLS"]);
  });

  it("refuses a repository whose own rule has the id, and a client named by two services", () => {
    const own = arch({ rules: [{ id: "SYS-CALLS", type: "no_cycles", severity: "block", description: "d", rationale: "r" }] });
    expect(applySystemMap(own, WITH_CLIENTS, "acme/billing", "acme").conflicts.join()).toMatch(/own rule SYS-CALLS/);
    const twice = { services: [{ name: "a", repo: "o/a", clients: ["x"] }, { name: "b", repo: "o/b", clients: ["x"] }], contracts: [] };
    expect(systemMapErrors(twice).join()).toMatch(/client of both a and b/);
    expect(systemMapErrors({ services: [{ name: "a", repo: "o/a", clients: ["has space"] }], contracts: [] }).join()).toMatch(/package names/);
  });

  it("is checked like any rule, naming the service a package belongs to", async () => {
    const { checkArchitecture, buildGraphFromFiles } = await import("./index.js");
    const a = applySystemMap(arch({ modules: { app: { paths: ["src/**"] } }, layers: ["app"] }), WITH_CLIENTS, "acme/billing", "acme").arch;
    const graph = buildGraphFromFiles({ "src/pay.ts": `import { charge } from "acme_ledger_client";\nimport { me } from "@acme/users-client";\n`, "package.json": "{}" }, a);
    const result = checkArchitecture(a, graph);
    const calls = result.violations.filter((v) => v.ruleId === "SYS-CALLS");
    expect(calls).toHaveLength(1);
    expect(calls[0].message).toMatch(/imports package "acme_ledger_client", the client of the ledger service, which this repository does not use in the system map/);
    expect(renderAgentRules(a)).toMatch(/SYS-CALLS \[block\] \(system map: calls between services\): billing only calls the services the system map lists it as using: users\./);
  });

  it("is described to the approver as calls", () => {
    const ARCH = "voxium/architecture.json";
    const a1 = applySystemMap(arch(), WITH_CLIENTS, "acme/billing", "acme").arch;
    const a2 = applySystemMap(a1, { ...WITH_CLIENTS, version: 4, contracts: [] }, "acme/billing", "acme").arch;
    const lines = (x: Architecture, y: Architecture) => describeRuleChanges({ [ARCH]: JSON.stringify(x) }, { [ARCH]: JSON.stringify(y) }, [ARCH]).join("\n");
    expect(lines(a1, a2)).toMatch(/Rule SYS-CALLS now forbids calling users \(@acme\/users-client, github.com\/acme\/users\/gen\/go\)/);
    expect(lines(a2, a1)).toMatch(/Rule SYS-CALLS allows calling users \(@acme\/users-client, github.com\/acme\/users\/gen\/go\) again/);
  });

  it("is validated: only the system map's rule may carry the mark", () => {
    const rule = { id: "SYS-CALLS", type: "deny_external", module: "*", packages: ["x"], severity: "block", description: "d", rationale: "r", system: { version: 1, services: { x: "a" } } };
    expect(validateArchitecture(arch({ rules: [rule as never] })).errors).toEqual([]);
    expect(validateArchitecture(arch({ rules: [{ ...rule, id: "MINE" } as never] })).ok).toBe(false);
    expect(validateArchitecture(arch({ rules: [{ ...rule, module: "api" } as never] })).ok).toBe(false);
    expect(validateArchitecture(arch({ rules: [{ ...rule, system: { version: 1, services: { "a b": "x" } } } as never] })).ok).toBe(false);
  });
});

describe("services that share a repository", () => {
  const MONO: SystemMapVersion = {
    version: 7,
    services: [
      { name: "users", repo: "acme/mono", paths: ["services/users/**"] },
      { name: "billing", repo: "acme/mono", paths: ["services/billing/**"] },
      { name: "admin", repo: "acme/mono", paths: ["services/admin/**"] },
      { name: "web", repo: "acme/web" },
    ],
    contracts: [{ path: "services/users/api.yaml", service: "users", consumers: [{ service: "billing", channel: "http" }, { service: "web", channel: "http" }] }],
  };
  const mono = (extra: Partial<Architecture> = {}) => arch({ modules: { app: { paths: ["services/**"] } }, layers: ["app"], ...extra });

  it("gives a repository of several services the rule that keeps them apart", () => {
    const rule = systemSlice(MONO, "acme/mono").rules.find((r) => r.id === "SYS-SERVICES")!;
    expect(rule).toMatchObject({
      type: "service_dependency",
      services: [{ name: "users", paths: ["services/users/**"] }, { name: "billing", paths: ["services/billing/**"] }, { name: "admin", paths: ["services/admin/**"] }],
      allowed: [{ from: "billing", to: "users" }],
      system: { version: 7 },
    });
    expect(rule.description).toBe("The services in this repository import each other's code only where the system map lists one as using the other: billing uses users.");
    // One service, or services without folders, need no such rule.
    expect(systemSlice(MONO, "acme/web").rules.some((r) => r.id === "SYS-SERVICES")).toBe(false);
    expect(systemSlice({ ...MONO, services: MONO.services.map((s) => ({ ...s, paths: undefined })) }, "acme/mono").rules.map((r) => r.id)).toEqual(["SYS-URLS"]);
  });

  it("fails an import into another service's code that the map does not allow, and nothing else", async () => {
    const { checkArchitecture, buildGraphFromFiles } = await import("./index.js");
    const a = applySystemMap(mono(), MONO, "acme/mono", "acme").arch;
    expect(validateArchitecture(a).errors).toEqual([]);
    const files = {
      "services/users/model.ts": "export const user = 1;\n",
      "services/users/helpers.ts": 'import { user } from "./model";\nexport const u = user;\n',
      "services/billing/pay.ts": 'import { user } from "../users/model";\nexport const p = user;\n',
      "services/admin/panel.ts": 'import { p } from "../billing/pay";\nexport const x = p;\n',
      "shared/log.ts": 'import { u } from "../services/users/helpers";\nexport const l = u;\n',
    };
    const result = checkArchitecture(a, buildGraphFromFiles(files, a));
    const found = result.violations.filter((v) => v.ruleId === "SYS-SERVICES");
    expect(found.map((v) => v.id)).toEqual(["SYS-SERVICES:services/admin/panel.ts->services/billing/pay.ts"]);
    expect(found[0].message).toBe("services/admin/panel.ts imports services/billing/pay.ts of the billing service, which admin does not use in the system map.");
    expect(found[0].line).toBe(1);
    const block = renderAgentRules(a);
    expect(block).toMatch(/Where each service's code is \(SYS-SERVICES\): `users` in services\/users\/\*\*; `billing` in services\/billing\/\*\*; `admin` in services\/admin\/\*\*/);
    expect(block).toMatch(/SYS-SERVICES \[block\] \(system map: calls between services\)/);
  });

  it("answers an agent's check_import before the import is written", async () => {
    const { checkImport } = await import("./tools.js");
    const a = applySystemMap(mono(), MONO, "acme/mono", "acme").arch;
    const ctx = { arch: a, files: { "services/admin/panel.ts": "", "services/users/model.ts": "export {};\n", "services/billing/pay.ts": "export {};\n" } } as never;
    expect(checkImport(ctx, "services/admin/panel.ts", "services/billing/pay.ts").allowed).toBe(false);
    expect(checkImport(ctx, "services/billing/pay.ts", "services/users/model.ts").allowed).toBe(true);
  });

  it("is described to the approver as who may import whom", () => {
    const ARCH = "voxium/architecture.json";
    const a1 = applySystemMap(mono(), MONO, "acme/mono", "acme").arch;
    const next = { ...MONO, version: 8, contracts: [{ ...MONO.contracts[0], consumers: [...MONO.contracts[0].consumers, { service: "admin", channel: "http" as const }] }] };
    const a2 = applySystemMap(a1, next, "acme/mono", "acme").arch;
    const lines = describeRuleChanges({ [ARCH]: JSON.stringify(a1) }, { [ARCH]: JSON.stringify(a2) }, [ARCH]).join("\n");
    expect(lines).toMatch(/Rule SYS-SERVICES now lets admin import users/);
    const fresh = describeRuleChanges({ [ARCH]: JSON.stringify(mono()) }, { [ARCH]: JSON.stringify(a1) }, [ARCH]).join("\n");
    expect(fresh).toMatch(/Rule SYS-SERVICES has the service users, in services\/users\/\*\*/);
    expect(fresh).toMatch(/Rule SYS-SERVICES lets billing import users/);
  });

  it("is validated", () => {
    const good = { id: "SVC", type: "service_dependency", services: [{ name: "a", paths: ["a/**"] }, { name: "b", paths: ["b/**"] }], allowed: [{ from: "a", to: "b" }], severity: "block", description: "d", rationale: "r" };
    expect(validateArchitecture(arch({ rules: [good as never] })).errors).toEqual([]);
    expect(validateArchitecture(arch({ rules: [{ ...good, services: [good.services[0]] } as never] })).ok).toBe(false);
    expect(validateArchitecture(arch({ rules: [{ ...good, allowed: [{ from: "a", to: "c" }] } as never] })).ok).toBe(false);
    expect(validateArchitecture(arch({ rules: [{ ...good, allowed: [{ from: "a", to: "a" }] } as never] })).ok).toBe(false);
    expect(validateArchitecture(arch({ rules: [{ ...good, services: [{ name: "a", paths: [] }, good.services[1]] } as never] })).ok).toBe(false);
    expect(validateArchitecture(arch({ rules: [{ ...good, id: "SYS-SERVICES", system: { version: 1 } } as never] })).errors).toEqual([]);
    expect(validateArchitecture(arch({ rules: [{ ...good, id: "SYS-CALLS", system: { version: 1 } } as never] })).ok).toBe(false);
  });
});

describe("calls the map does not allow, in a snapshot", () => {
  it("are counted by the service they come from and the one they reach, with the known ones apart", async () => {
    const { buildGraphFromFiles, buildSnapshot, checkArchitecture } = await import("./index.js");
    const MONO: SystemMapVersion = {
      version: 2,
      services: [
        { name: "orders", repo: "acme/mono", paths: ["services/orders/**"] },
        { name: "stock", repo: "acme/mono", paths: ["services/stock/**"] },
        { name: "ledger", repo: "acme/ledger", clients: ["ledger_client"] },
      ],
      contracts: [],
    };
    const a = applySystemMap(arch({ modules: { app: { paths: ["services/**"] } }, layers: ["app"] }), MONO, "acme/mono", "acme").arch;
    const files = {
      "services/orders/a.ts": 'import { s } from "../stock/s";\nimport { pay } from "ledger_client";\nexport const a = s + pay;\n',
      "services/orders/b.ts": 'import { s } from "../stock/s";\nexport const b = s;\n',
      "services/stock/s.ts": "export const s = 1;\n",
    };
    const graph = buildGraphFromFiles(files, a);
    const result = checkArchitecture(a, graph, { baseline: ["SYS-SERVICES:services/orders/b.ts->services/stock/s.ts"] });
    const snap = buildSnapshot(a, graph, result);
    expect(snap.serviceCalls).toEqual([
      { from: "orders", to: "stock", count: 2, known: 1 },
      { from: "orders", to: "ledger", count: 1, known: 0 },
    ]);
    expect(snap.systemVersion).toBe(2);
  });
});

describe("the agent tools for the system map", () => {
  const MAP2: SystemMapVersion = {
    version: 9,
    services: [
      { name: "orders", repo: "acme/mono", paths: ["services/orders/**"] },
      { name: "stock", repo: "acme/mono", paths: ["services/stock/**"] },
      { name: "users", repo: "acme/users", clients: ["@acme/users-client"] },
      { name: "ledger", repo: "acme/ledger", clients: ["ledger_client"] },
    ],
    contracts: [
      { path: "api/users.yaml", service: "users", consumers: [{ service: "orders", channel: "http" }] },
      { path: "services/stock/api.proto", service: "stock", kind: "protobuf", consumers: [{ service: "orders", channel: "grpc" }] },
    ],
  };
  const ctxOf = async (a: Architecture) => ({ arch: a, files: {}, baseline: [] }) as import("./tools.js").ToolContext;

  it("tell an agent which service a path is in, what it may call and how, and what it must not", async () => {
    const { getSystemContext } = await import("./tools.js");
    const a = applySystemMap(arch({ modules: { app: { paths: ["services/**"] } }, layers: ["app"] }), MAP2, "acme/mono", "acme").arch;
    const got = getSystemContext(await ctxOf(a), "services/orders/checkout.ts");
    expect(got).toMatchObject({
      inSystemMap: true,
      organization: "acme",
      mapVersion: 9,
      service: "orders",
      mayCall: [{ service: "users", importClient: ["@acme/users-client"], over: ["http"] }, { service: "stock", sameRepository: true }],
      mustNotCall: [{ service: "ledger", clientPackages: ["ledger_client"] }],
      offers: [{ contract: "services/stock/api.proto", usedBy: ["orders"] }],
    });
    expect(getSystemContext(await ctxOf(arch()))).toMatchObject({ inSystemMap: false });
  });

  it("answer whether a call is allowed, by service or by client package", async () => {
    const { checkServiceCall } = await import("./tools.js");
    const ctx = await ctxOf(applySystemMap(arch({ modules: { app: { paths: ["services/**"] } }, layers: ["app"] }), MAP2, "acme/mono", "acme").arch);
    expect(checkServiceCall(ctx, "services/orders/a.ts", "users")).toMatchObject({ allowed: true, from: "orders", to: "users", importClient: ["@acme/users-client"] });
    expect(checkServiceCall(ctx, "services/orders/a.ts", "@acme/users-client/v2")).toMatchObject({ allowed: true, to: "users" });
    expect(checkServiceCall(ctx, "services/orders/a.ts", "ledger_client")).toMatchObject({ allowed: false, to: "ledger", rule: "SYS-CALLS", alternatives: [{ service: "users", importClient: ["@acme/users-client"] }] });
    expect(checkServiceCall(ctx, "services/orders/a.ts", "stock")).toMatchObject({ allowed: true, to: "stock" });
    expect(checkServiceCall(ctx, "services/stock/s.ts", "orders")).toMatchObject({ allowed: false, from: "stock", to: "orders", rule: "SYS-SERVICES" });
    expect(checkServiceCall(ctx, "services/orders/a.ts", "orders")).toMatchObject({ allowed: true });
    // A name Voxium does not know is neither allowed nor refused: it may be a package, or a service this repository does not use.
    expect(checkServiceCall(ctx, "services/orders/a.ts", "lodash")).toMatchObject({ allowed: null, to: null });
  });

  it("are named in the agent rules block of a repository in the map", () => {
    const a = applySystemMap(arch(), MAP2, "acme/users", "acme").arch;
    expect(renderAgentRules(a)).toMatch(/get_system_context/);
    expect(renderAgentRules(arch())).not.toMatch(/get_system_context/);
  });
});

describe("imports through shared code", () => {
  const MAP3: SystemMapVersion = {
    version: 4,
    services: [
      { name: "billing", repo: "acme/mono", paths: ["services/billing/**"] },
      { name: "users", repo: "acme/mono", paths: ["services/users/**"] },
      { name: "admin", repo: "acme/mono", paths: ["services/admin/**"] },
    ],
    contracts: [{ path: "services/users/api.yaml", service: "users", consumers: [{ service: "billing", channel: "http" }] }],
  };
  const base = () => applySystemMap(arch({ modules: { app: { paths: ["services/**"] }, lib: { paths: ["shared/**"] } }, layers: ["app", "lib"] }), MAP3, "acme/mono", "acme").arch;
  const FILES = {
    "services/billing/pay.ts": 'import { fmt } from "../../shared/fmt";\nimport { who } from "../../shared/who";\nexport const p = fmt + who;\n',
    "shared/fmt.ts": 'import { inner } from "./inner";\nexport const fmt = inner;\n',
    "shared/inner.ts": 'import { panel } from "../services/admin/panel";\nimport { fmt } from "./fmt";\nexport const inner = panel;\n',
    "shared/who.ts": 'import { user } from "../services/users/user";\nexport const who = user;\n',
    "services/admin/panel.ts": "export const panel = 1;\n",
    "services/users/user.ts": "export const user = 1;\n",
  };

  it("fail when a shared file leads into a service the importing one does not use, even through a cycle", async () => {
    const { buildGraphFromFiles, buildSnapshot, checkArchitecture } = await import("./index.js");
    const a = base();
    const graph = buildGraphFromFiles(FILES, a);
    const result = checkArchitecture(a, graph);
    const found = result.violations.filter((v) => v.ruleId === "SYS-SERVICES");
    // billing uses users, so shared/who.ts is fine; shared/fmt.ts leads to admin, which billing does not use.
    expect(found.map((v) => v.id)).toEqual(["SYS-SERVICES:services/billing/pay.ts->shared/fmt.ts=>admin"]);
    expect(found[0].message).toBe("services/billing/pay.ts imports shared/fmt.ts, which leads to the code of the admin service through files in no service, and billing does not use admin in the system map.");
    expect(buildSnapshot(a, graph, result).serviceCalls).toEqual([{ from: "billing", to: "admin", count: 1, known: 0 }]);
  });

  it("are caught by check_import before the import is written", async () => {
    const { checkImport } = await import("./tools.js");
    const ctx = { arch: base(), files: FILES, baseline: [] } as never;
    const bad = checkImport(ctx, "services/billing/new.ts", "shared/fmt.ts");
    expect(bad.allowed).toBe(false);
    expect(bad.problems.map((p: { rule: string }) => p.rule)).toEqual(["SYS-SERVICES"]);
    expect(checkImport(ctx, "services/billing/new.ts", "shared/who.ts").allowed).toBe(true);
  });
});
