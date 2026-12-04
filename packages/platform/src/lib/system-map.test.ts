import { describe, expect, it } from "vitest";
import type { SystemMap } from "@voxium/core";
import { describeMapChange, DIAGRAM, hiddenRepos, layoutSystem, readSentMap, redactMap } from "./system-map";

const MAP: SystemMap = {
  services: [
    { name: "users", repo: "Acme/Users" },
    { name: "billing", repo: "acme/billing" },
    { name: "ledger", repo: "acme/ledger" },
  ],
  contracts: [{ path: "api/openapi.yaml", service: "users", consumers: [{ service: "billing", channel: "http" }] }],
};
const visible = new Map([["acme/users", "Acme/Users"]]);

describe("the map as a viewer sees it", () => {
  it("puts placeholders where repositories they cannot open were, in a fixed order", () => {
    expect(hiddenRepos(MAP, new Set(visible.keys()))).toEqual(["acme/billing", "acme/ledger"]);
    expect(redactMap(MAP, new Set(visible.keys())).services.map((s) => s.repo)).toEqual(["Acme/Users", "@hidden-1", "@hidden-2"]);
  });

  it("turns placeholders back into names, writes names as Voxium has them, and refuses others", () => {
    const sent = redactMap(MAP, new Set(visible.keys()));
    sent.services[0] = { ...sent.services[0], repo: "acme/users" };
    const read = readSentMap(JSON.stringify(sent), MAP, visible);
    expect(read.ok && read.map.services.map((s) => s.repo)).toEqual(["Acme/Users", "acme/billing", "acme/ledger"]);
    expect(readSentMap(JSON.stringify({ ...sent, services: [...sent.services, { name: "x", repo: "acme/secret" }] }), MAP, visible)).toMatchObject({ ok: false });
    expect(readSentMap(JSON.stringify({ ...sent, services: [...sent.services.slice(0, 2), { name: "ledger", repo: "@hidden-3" }] }), MAP, visible)).toMatchObject({ ok: false });
    expect(readSentMap("{", MAP, visible)).toMatchObject({ ok: false });
    expect(readSentMap("x".repeat(300_000), MAP, visible)).toMatchObject({ ok: false });
  });
});

describe("what a version changes", () => {
  it("is said in plain lines, without naming repositories the viewer cannot open", () => {
    const next: SystemMap = {
      services: [{ name: "users", repo: "Acme/Users" }, { name: "billing", repo: "acme/billing2" }, { name: "web", repo: "Acme/Users", description: "Site" }],
      contracts: [{ path: "api/openapi.yaml", service: "users", consumers: [{ service: "web", channel: "http" }] }],
    };
    const label = (r: string) => (visible.has(r.toLowerCase()) ? r : "a repository you cannot open");
    const lines = describeMapChange(MAP, next, label);
    expect(lines).toEqual([
      "Moves the service billing from a repository you cannot open to a repository you cannot open",
      "Adds the service web, in Acme/Users",
      "Removes the service ledger",
      "api/openapi.yaml of users is now used by web over http",
      "api/openapi.yaml of users is no longer used by billing over http",
    ]);
    expect(lines.join()).not.toMatch(/acme\/(billing|ledger)/);
  });
});

describe("the map as a picture", () => {
  it("puts users above what they use, and marks calls the map does not list", () => {
    const map: SystemMap = {
      services: [{ name: "web", repo: "a/web" }, { name: "billing", repo: "a/billing" }, { name: "users", repo: "a/users" }],
      contracts: [
        { path: "u.yaml", service: "users", consumers: [{ service: "billing", channel: "http" }, { service: "web", channel: "grpc" }] },
        { path: "b.yaml", service: "billing", consumers: [{ service: "web", channel: "http" }] },
      ],
    };
    const { nodes, edges, height } = layoutSystem(map, [{ from: "users", to: "web", count: 2, known: 1 }, { from: "ghost", to: "web", count: 9, known: 0 }]);
    const y = (n: string) => nodes.find((x) => x.name === n)!.y;
    expect(y("web")).toBeLessThan(y("billing"));
    expect(y("billing")).toBeLessThan(y("users"));
    expect(height).toBe(3 * DIAGRAM.rowH);
    expect(edges).toEqual([
      { from: "billing", to: "users", kind: "uses", channels: ["http"], count: 0, known: 0 },
      { from: "web", to: "billing", kind: "uses", channels: ["http"], count: 0, known: 0 },
      { from: "web", to: "users", kind: "uses", channels: ["grpc"], count: 0, known: 0 },
      { from: "users", to: "web", kind: "undeclared", channels: [], count: 2, known: 1 },
    ]);
  });

  it("survives a cycle and wraps long rows", () => {
    const services = Array.from({ length: 8 }, (_, i) => ({ name: `s${i}`, repo: `a/s${i}` }));
    const map: SystemMap = { services, contracts: [{ path: "x.yaml", service: "s0", consumers: [{ service: "s1", channel: "http" }] }, { path: "y.yaml", service: "s1", consumers: [{ service: "s0", channel: "http" }] }] };
    const { nodes } = layoutSystem(map, []);
    expect(nodes).toHaveLength(8);
    expect(new Set(nodes.map((n) => n.y)).size).toBeGreaterThanOrEqual(2);
  });
});

describe("data in the map", () => {
  const WITH_DATA: SystemMap = {
    ...MAP,
    data: [
      { name: "accounts", kind: "table", owner: "users" },
      { name: "invoices", kind: "table", owner: "billing" },
      { name: "users.created", kind: "topic", owner: "users" },
    ],
  };

  it("keeps the data through a save, and through redaction", () => {
    const sent = redactMap(WITH_DATA, new Set(visible.keys()));
    expect(sent.data).toEqual(WITH_DATA.data);
    sent.services[0] = { ...sent.services[0], repo: "acme/users" };
    const read = readSentMap(JSON.stringify(sent), WITH_DATA, visible);
    expect(read.ok && read.map.data).toEqual(WITH_DATA.data);
    expect(read.ok && JSON.parse(read.text).data).toHaveLength(3);
    const none = readSentMap(JSON.stringify({ ...sent, data: [] }), WITH_DATA, visible);
    expect(none.ok && "data" in JSON.parse(none.text)).toBe(false);
  });

  it("says what a new version does to data", () => {
    const next: SystemMap = {
      ...MAP,
      data: [
        { name: "accounts", kind: "table", owner: "billing" },
        { name: "users.created", kind: "topic", owner: "users", description: "Sent when an account opens" },
        { name: "receipts", kind: "bucket", owner: "billing" },
      ],
    };
    expect(describeMapChange(WITH_DATA, next, (r) => r)).toEqual([
      "Moves the table accounts from users to billing: only its code may write it",
      "Changes the description of the topic users.created",
      "Says billing owns the bucket receipts",
      "Removes the table invoices, so any service may write it",
    ]);
  });

  it("says who may read data, and keeps readers through the page", () => {
    const limited = (readers?: string[]): SystemMap => ({ ...MAP, data: [{ name: "accounts", kind: "table", owner: "users", ...(readers ? { readers } : {}) }] });
    expect(describeMapChange(limited(), limited([]), (r) => r)).toEqual(["Lets only users read the table accounts"]);
    expect(describeMapChange(limited(), limited(["billing"]), (r) => r)).toEqual(["Lets only users and billing read the table accounts"]);
    expect(describeMapChange(limited([]), limited(["billing"]), (r) => r)).toEqual(["Lets billing read the table accounts"]);
    expect(describeMapChange(limited(["billing"]), limited([]), (r) => r)).toEqual(["No longer lets billing read the table accounts"]);
    expect(describeMapChange(limited(["billing"]), limited(), (r) => r)).toEqual(["Lets any service read the table accounts"]);
    const visible = new Map(MAP.services.map((x) => [x.repo.toLowerCase(), x.repo]));
    const read = readSentMap(JSON.stringify(limited(["billing"])), limited(), visible);
    expect(read.ok && read.map.data).toEqual([{ name: "accounts", kind: "table", owner: "users", readers: ["billing"] }]);
    const ghost = readSentMap(JSON.stringify(limited(["ghost"])), limited(), visible);
    expect(ghost.ok).toBe(false);
  });
});

describe("domains and the communication rule in the map", () => {
  const ruled: SystemMap = {
    ...MAP,
    services: MAP.services.map((s) => ({ ...s, domain: s.name === "users" ? "identity" : "money" })),
    communication: { betweenDomains: ["event", "http"] },
  };

  it("keeps domains and the rule through a save, and through redaction", () => {
    const sent = redactMap(ruled, new Set(visible.keys()));
    expect(sent.communication).toEqual(ruled.communication);
    sent.services[0] = { ...sent.services[0], repo: "acme/users" };
    const read = readSentMap(JSON.stringify(sent), ruled, visible);
    expect(read.ok && read.map.communication).toEqual(ruled.communication);
    expect(read.ok && read.map.services.map((s) => s.domain)).toEqual(ruled.services.map((s) => s.domain));
  });

  it("refuses a save whose uses break the rule", () => {
    const sent = redactMap({ ...ruled, communication: { betweenDomains: ["event"] } }, new Set(visible.keys()));
    sent.services[0] = { ...sent.services[0], repo: "acme/users" };
    const read = readSentMap(JSON.stringify(sent), ruled, visible);
    expect(read.ok).toBe(false);
    expect(!read.ok && read.errors.join(" ")).toMatch(/may talk to services of identity only over events/);
  });

  it("says what a new version does to domains and the rule", () => {
    expect(describeMapChange(MAP, ruled, (r) => r)).toEqual([
      "Puts users in the domain identity",
      "Puts billing in the domain money",
      "Puts ledger in the domain money",
      "Services of different domains may talk only over HTTP or events, unless a pair of domains is allowed more",
    ]);
    const next: SystemMap = { ...ruled, communication: { betweenDomains: ["event"], allow: [{ from: "money", to: "identity", channels: ["http"] }] } };
    expect(describeMapChange(ruled, next, (r) => r)).toEqual([
      "Services of different domains may now talk only over events, instead of only over HTTP or events",
      "Services of money may also call services of identity over HTTP",
    ]);
    expect(describeMapChange(next, { ...MAP }, (r) => r)).toEqual([
      "Takes users out of the domain identity",
      "Takes billing out of the domain money",
      "Takes ledger out of the domain money",
      "Removes the communication rule, so services of different domains may call each other wherever the map lists a use",
    ]);
  });

  it("writes each service's domain in the picture", () => {
    const { nodes } = layoutSystem(ruled, []);
    expect(Object.fromEntries(nodes.map((n) => [n.name, n.domain]))).toEqual({ billing: "money", ledger: "money", users: "identity" });
  });
});
