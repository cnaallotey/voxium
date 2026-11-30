import { describe, expect, it } from "vitest";
import type { SystemMap } from "@voxium/core";
import { describeMapChange, hiddenRepos, readSentMap, redactMap } from "./system-map";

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
