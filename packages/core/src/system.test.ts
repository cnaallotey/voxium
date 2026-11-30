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
    expect(errs({ services: [], contracts: [], extra: 1 })).toMatch(/only services and contracts/);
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

  it("gives a consumer repository its services and no contracts", () => {
    const { arch: a } = applySystemMap(arch(), MAP, "acme/web", "acme");
    expect(a.contracts).toBeUndefined();
    expect(a.meta?.system).toEqual({ org: "acme", version: 3, services: ["web"] });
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
    expect(renderAgentRules(arch())).not.toMatch(/Contracts other services/);
  });
});
