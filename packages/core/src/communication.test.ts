import { describe, expect, it } from "vitest";
import { checkArchitecture } from "./check.js";
import { channelsInWords, limitOf } from "./communication.js";
import { buildGraphFromFiles } from "./graph.js";
import { validateArchitecture } from "./schema.js";
import { draftSystemMap, wantForDraft, type RepoSnapshot } from "./system-draft.js";
import { applySystemMap, systemMapErrors, systemSlice, type SystemMapVersion } from "./system.js";
import { checkServiceCall, getSystemContext } from "./tools.js";
import type { Architecture } from "./types.js";

/** Commerce (web, orders) and finance (ledger) talk only through events; audit belongs to no domain. */
const MAP: SystemMapVersion = {
  version: 7,
  services: [
    { name: "web", repo: "acme/web", domain: "commerce" },
    { name: "orders", repo: "acme/orders", domain: "commerce", clients: ["@acme/orders-client"] },
    { name: "ledger", repo: "acme/ledger", domain: "finance", clients: ["@acme/ledger-client"] },
    { name: "audit", repo: "acme/audit", clients: ["@acme/audit-client"] },
  ],
  contracts: [
    { path: "api.yaml", service: "orders", consumers: [{ service: "web", channel: "http" }] },
    { path: "events/entry.json", service: "ledger", kind: "jsonschema", consumers: [{ service: "orders", channel: "event" }] },
    { path: "api.yaml", service: "audit", consumers: [{ service: "orders", channel: "http" }] },
  ],
  communication: { betweenDomains: ["event"] },
};

const ARCH: Architecture = { version: 1, modules: { app: { paths: ["**"] } }, layers: ["app"], rules: [], exceptions: [] };
const orders = (map: SystemMapVersion = MAP) => applySystemMap(ARCH, map, "acme/orders", "acme");
/** A map as people save it: without the version Voxium gives it. */
const plain = (m: object) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== "version"));
const errs = (m: object) => systemMapErrors(plain(m)).join("\n");

describe("domains and the communication rule in the map", () => {
  it("accepts a map whose uses keep to the rule, and says channels in words", () => {
    expect(systemMapErrors(plain(MAP))).toEqual([]);
    expect(channelsInWords(["event"])).toBe("over events");
    expect(channelsInWords(["event", "http"])).toBe("over HTTP or events");
    expect(channelsInWords([])).toBe("not at all");
  });

  it("refuses a use between domains over a channel the rule does not allow, naming both domains", () => {
    const http = { ...MAP, contracts: [...MAP.contracts, { path: "api.yaml", service: "ledger", consumers: [{ service: "web", channel: "http" as const }] }] };
    expect(errs(http)).toBe("web uses ledger over http, but services of commerce may talk to services of finance only over events. Change the channel, or allow it between the two domains.");
    // Allowed one way only: from commerce to finance.
    const allowed = { ...http, communication: { betweenDomains: ["event" as const], allow: [{ from: "commerce", to: "finance", channels: ["http" as const] }] } };
    expect(systemMapErrors(plain(allowed))).toEqual([]);
    const back = { ...allowed, contracts: [...allowed.contracts, { path: "api.yaml", service: "web", consumers: [{ service: "ledger", channel: "http" as const }] }] };
    expect(errs(back)).toMatch(/ledger uses web over http, but services of finance may talk to services of commerce only over events/);
    // No channel at all between domains.
    expect(errs({ ...MAP, communication: { betweenDomains: [] } })).toMatch(/orders uses ledger over event, but services of commerce may talk to services of finance not at all/);
  });

  it("names what is wrong with domains and the rule", () => {
    expect(errs({ ...MAP, services: [{ name: "a", repo: "o/a", domain: "two words" }], contracts: [] })).toMatch(/a domain is named with letters/);
    expect(errs({ ...MAP, communication: { betweenDomains: ["smoke"] } })).toMatch(/betweenDomains lists each of http, grpc, event/);
    expect(errs({ ...MAP, communication: { betweenDomains: ["event", "event"] } })).toMatch(/at most once/);
    expect(errs({ ...MAP, communication: { betweenDomains: [], more: 1 } })).toMatch(/communication has betweenDomains/);
    expect(errs({ ...MAP, communication: { betweenDomains: ["event"], allow: [{ from: "sales", to: "finance", channels: ["http"] }] } })).toMatch(/from must be the domain of a service/);
    expect(errs({ ...MAP, communication: { betweenDomains: ["event"], allow: [{ from: "finance", to: "finance", channels: ["http"] }] } })).toMatch(/already talk freely/);
    expect(errs({ ...MAP, communication: { betweenDomains: ["event"], allow: [{ from: "commerce", to: "finance", channels: [] }] } })).toMatch(/channels lists one or more/);
    const twice = { from: "commerce", to: "finance", channels: ["http"] };
    expect(errs({ ...MAP, communication: { betweenDomains: ["event"], allow: [twice, twice] } })).toMatch(/listed twice/);
    expect(errs({ ...MAP, extra: 1 })).toMatch(/only services, contracts, data and communication/);
  });

  it("limits only pairs of services in two different domains", () => {
    const limit = limitOf(MAP);
    expect(limit("orders", "ledger")).toEqual(new Set(["event"]));
    expect(limit("web", "orders")).toBeNull();
    expect(limit("orders", "audit")).toBeNull();
    expect(limitOf({ ...MAP, communication: undefined })("orders", "ledger")).toBeNull();
  });
});

describe("enforcing the communication rule", () => {
  const files = {
    "src/post.ts": 'import { post } from "@acme/ledger-client";\nexport const p = post;\n',
    "src/sync.ts": 'export const s = fetch("http://ledger:8080/entries");\n',
    "src/audit.ts": 'import { log } from "@acme/audit-client";\nexport const a = () => fetch("http://audit:80/log").then(log);\n',
  };

  it("changes nothing without a rule: a use over events still lets a service call directly", () => {
    const { arch, conflicts } = orders({ ...MAP, communication: undefined });
    expect(conflicts).toEqual([]);
    expect(checkArchitecture(arch, buildGraphFromFiles(files)).violations).toEqual([]);
  });

  it("gives a repository rules that forbid direct calls across domains, in a file an older check still reads", () => {
    const { arch, conflicts } = orders();
    expect(conflicts).toEqual([]);
    expect(validateArchitecture(arch).errors).toEqual([]);
    const calls = arch.rules.find((r) => r.id === "SYS-CALLS")!;
    expect(calls).toMatchObject({ type: "deny_external", packages: ["@acme/ledger-client"], system: { version: 7, services: { "@acme/ledger-client": "ledger" } } });
    expect(calls.description).toBe("orders only calls the services the system map lists it as using: audit. By the communication rule between domains, orders reaches ledger only over events.");
    expect(arch.rules.find((r) => r.id === "SYS-URLS")).toMatchObject({ uses: [{ from: "orders", to: "audit" }] });
    // Agents see ledger as used over events, with no client to import.
    expect(arch.meta?.system?.uses).toEqual([
      { service: "audit", channels: ["http"], clients: ["@acme/audit-client"] },
      { service: "ledger", channels: ["event"] },
    ]);
  });

  it("fails a client import and a URL across domains, in words that name the rule, and passes calls to a service with no domain", () => {
    const found = checkArchitecture(orders().arch, buildGraphFromFiles(files)).violations;
    expect(found.map((v) => v.id)).toEqual(["SYS-URLS:src/sync.ts->ledger", "SYS-CALLS:src/post.ts->@acme/ledger-client"]);
    expect(found[0].message).toBe("src/sync.ts calls the ledger service directly through the address ledger, which orders may reach only through events: the system map's communication rule allows no direct calls between their domains.");
    expect(found[1].message).toMatch(/the client of the ledger service, which this repository may reach only through events/);
    expect(found[1].fix).toMatch(/^Publish or subscribe to ledger's events instead/);
  });

  it("lets a pair of domains call directly when the map allows it", () => {
    const map: SystemMapVersion = {
      ...MAP,
      contracts: [...MAP.contracts, { path: "api.yaml", service: "ledger", consumers: [{ service: "orders", channel: "http" }] }],
      communication: { betweenDomains: ["event"], allow: [{ from: "commerce", to: "finance", channels: ["http"] }] },
    };
    const { arch, conflicts } = orders(map);
    expect(conflicts).toEqual([]);
    expect(arch.rules.some((r) => r.id === "SYS-CALLS")).toBe(false);
    expect(checkArchitecture(arch, buildGraphFromFiles(files)).violations).toEqual([]);
  });

  it("keeps services of two domains apart in one repository", () => {
    const map: SystemMapVersion = {
      version: 2,
      services: [
        { name: "shop", repo: "acme/mono", domain: "commerce", paths: ["shop/**"] },
        { name: "books", repo: "acme/mono", domain: "finance", paths: ["books/**"] },
      ],
      contracts: [{ path: "books/events.json", service: "books", kind: "jsonschema", consumers: [{ service: "shop", channel: "event" }] }],
      communication: { betweenDomains: ["event"] },
    };
    const { arch } = applySystemMap(ARCH, map, "acme/mono", "acme");
    const rule = arch.rules.find((r) => r.id === "SYS-SERVICES")!;
    expect(rule).toMatchObject({ allowed: [] });
    expect(rule.description).toMatch(/shop reaches books only over events/);
    const mono = { "shop/a.ts": 'import { total } from "../books/ledger";\nexport const t = total;\n', "books/ledger.ts": "export const total = 1;\n" };
    expect(checkArchitecture(arch, buildGraphFromFiles(mono)).violations.map((v) => v.id)).toEqual(["SYS-SERVICES:shop/a.ts->books/ledger.ts"]);
    // Without the rule, a use over events lets shop import books' code, as before.
    const free = applySystemMap(ARCH, { ...map, communication: undefined }, "acme/mono", "acme").arch;
    expect(checkArchitecture(free, buildGraphFromFiles(mono)).violations).toEqual([]);
  });

  it("tells agents to use events, not a client or address", () => {
    const ctx = { arch: orders().arch, files: {} } as never;
    expect(checkServiceCall(ctx, "src/a.ts", "ledger")).toMatchObject({ allowed: false, to: "ledger", over: ["event"], rule: "SYS-CALLS" });
    expect(checkServiceCall(ctx, "src/a.ts", "@acme/ledger-client")).toMatchObject({ allowed: false, to: "ledger" });
    expect(checkServiceCall(ctx, "src/a.ts", "http://ledger:8080/x")).toMatchObject({ allowed: false, to: "ledger" });
    expect(checkServiceCall(ctx, "src/a.ts", "audit")).toMatchObject({ allowed: true, importClient: ["@acme/audit-client"] });
    const context = getSystemContext(ctx, "src/a.ts") as { mayCall: Array<Record<string, unknown>> };
    expect(context.mayCall.find((m) => m.service === "ledger")).toMatchObject({ over: ["event"], onlyThroughEvents: true });
    expect(context.mayCall.find((m) => m.service === "audit")).not.toHaveProperty("onlyThroughEvents");
  });
});

describe("drafting with the communication rule", () => {
  const repo = (name: string, files: Record<string, string>): RepoSnapshot => ({ repo: name, paths: Object.keys(files), files: Object.fromEntries(Object.entries(files).filter(([p]) => wantForDraft(p))) });

  it("does not record a direct call the rule forbids, and says it will fail", () => {
    const existing = {
      services: [
        { name: "orders", repo: "acme/orders", domain: "commerce" },
        { name: "ledger", repo: "acme/ledger", domain: "finance", clients: ["@acme/ledger-client"] },
      ],
      contracts: [{ path: "api.yaml", service: "ledger", consumers: [] }],
      communication: { betweenDomains: ["event" as const] },
    };
    const found = repo("acme/orders", { "package.json": JSON.stringify({ name: "orders", dependencies: { "@acme/ledger-client": "^1" } }) });
    const ledger = repo("acme/ledger", { "package.json": JSON.stringify({ name: "ledger" }), "clients/ts/package.json": JSON.stringify({ name: "@acme/ledger-client" }) });
    const { map, evidence } = draftSystemMap([found, ledger], existing);
    expect(systemMapErrors(map)).toEqual([]);
    expect(map.contracts[0].consumers).toEqual([]);
    expect(map.communication).toEqual({ betweenDomains: ["event"] });
    expect(evidence.map((e) => e.text).join("\n")).toMatch(/orders may reach ledger only over events by the communication rule between their domains, so this call is not recorded and will fail the check/);
  });
});

describe("what the review found", () => {
  it("leaves the words and the tools as they were for a repository of several services, without domains", () => {
    const map: SystemMapVersion = {
      version: 1,
      services: [
        { name: "a", repo: "acme/mono", paths: ["a/**"] },
        { name: "b", repo: "acme/mono", paths: ["b/**"] },
        { name: "d", repo: "acme/d", clients: ["@acme/d-client"] },
      ],
      contracts: [{ path: "api.yaml", service: "d", consumers: [{ service: "a", channel: "http" }] }],
    };
    const { arch } = applySystemMap(ARCH, map, "acme/mono", "acme");
    const found = checkArchitecture(arch, buildGraphFromFiles({ "b/d.ts": 'export const d = fetch("http://d:8080/x");\n' })).violations;
    expect(found.map((v) => v.message)).toEqual(["b/d.ts calls the d service through the address d, which b does not use in the system map."]);
    const ctx = { arch, files: {} } as never;
    expect(checkServiceCall(ctx, "b/d.ts", "@acme/d-client")).toMatchObject({ allowed: true, to: "d" });
    const context = getSystemContext(ctx, "b/d.ts") as { mayCall: Array<Record<string, unknown>> };
    expect(context.mayCall.find((m) => m.service === "d")).not.toHaveProperty("onlyThroughEvents");
  });

  it("refuses two spellings of one domain", () => {
    const map = { ...MAP, services: MAP.services.map((s) => (s.name === "web" ? { ...s, domain: "Commerce" } : s)) };
    expect(errs(map)).toMatch(/The domains commerce and Commerce differ only in capitals|The domains Commerce and commerce differ only in capitals/);
  });

  it("says a draft's direct call will fail when the map lists the use over events alone", () => {
    const repo = (name: string, files: Record<string, string>): RepoSnapshot => ({ repo: name, paths: Object.keys(files), files: Object.fromEntries(Object.entries(files).filter(([p]) => wantForDraft(p))) });
    const existing = {
      services: [
        { name: "orders", repo: "acme/orders", domain: "commerce" },
        { name: "ledger", repo: "acme/ledger", domain: "finance", clients: ["@acme/ledger-client"] },
      ],
      contracts: [{ path: "events.json", service: "ledger", consumers: [{ service: "orders", channel: "event" as const }] }],
      communication: { betweenDomains: ["event" as const], allow: [{ from: "commerce", to: "finance", channels: ["http" as const] }] },
    };
    const found = repo("acme/orders", { "package.json": JSON.stringify({ name: "orders", dependencies: { "@acme/ledger-client": "^1" } }) });
    const ledger = repo("acme/ledger", { "package.json": JSON.stringify({ name: "ledger" }), "clients/ts/package.json": JSON.stringify({ name: "@acme/ledger-client" }) });
    const { evidence } = draftSystemMap([found, ledger], existing);
    expect(evidence.map((e) => e.text).join("\n")).toMatch(/lists orders as using ledger only over events, .* so the check will fail it/);
  });
});
