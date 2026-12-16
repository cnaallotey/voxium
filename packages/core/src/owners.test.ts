import { describe, expect, it } from "vitest";
import { contractLabel } from "./contracts.js";
import { ownedChange, ownerIsLogin, ownerTeam } from "./owners.js";
import { ARCH_FILE_PATH } from "./protect.js";
import { validateArchitecture } from "./schema.js";
import type { Architecture, Rule } from "./types.js";

const words = { description: "d", rationale: "r", severity: "block" as const };
const base = (): Architecture => ({
  version: 1,
  modules: {
    ui: { paths: ["src/ui/**"], owners: ["alice", "@acme/web"] },
    data: { paths: ["src/data/**"], owners: ["bob"] },
    core: { paths: ["src/core/**"] },
  },
  layers: ["ui", "data", "core"],
  rules: [
    { id: "L", type: "layers", ...words } as Rule,
    { id: "N-ui", type: "naming", module: "ui", files: "**/*.ts", style: "kebab", ...words },
    { id: "P-data", type: "public_api", module: "data", entries: ["src/data/index.ts"], ...words },
  ],
  exceptions: [],
  contracts: [{ path: "api/ui.yaml", owner: "ui" }, { path: "api/core.yaml", owner: "core" }, { path: "api/none.yaml" }],
});

const text = (a: Architecture) => JSON.stringify(a, null, 2);
/** What ownedChange says when the rules go from the base to what `edit` makes of them. */
const owned = (edit: (a: Architecture) => void, extra: string[] = []) => {
  const after = base();
  edit(after);
  return ownedChange({ [ARCH_FILE_PATH]: text(base()) }, { [ARCH_FILE_PATH]: text(after) }, [ARCH_FILE_PATH, ...extra]);
};

describe("changes that owners of a module may approve", () => {
  it("are the rules about their module alone", () => {
    expect(owned((a) => ((a.rules[1] as { style: string }).style = "camel"))).toEqual([{ module: "ui", owners: ["alice", "@acme/web"] }]);
    expect(owned((a) => a.rules.push({ id: "X", type: "deny_external", module: "data", packages: ["lodash"], ...words }))).toEqual([{ module: "data", owners: ["bob"] }]);
    expect(owned((a) => a.rules.splice(2, 1))).toEqual([{ module: "data", owners: ["bob"] }]);
  });

  it("are a module's description", () => {
    expect(owned((a) => (a.modules.ui.description = "The screens"))).toEqual([{ module: "ui", owners: ["alice", "@acme/web"] }]);
  });

  it("need the owners of every module they touch", () => {
    expect(
      owned((a) => {
        a.modules.ui.description = "x";
        a.modules.data.description = "y";
      }),
    ).toEqual([
      { module: "data", owners: ["bob"] },
      { module: "ui", owners: ["alice", "@acme/web"] },
    ]);
  });

  it("are breaking changes to a contract their module owns", () => {
    const rules = { [ARCH_FILE_PATH]: text(base()) };
    expect(ownedChange(rules, rules, [contractLabel("api/ui.yaml")])).toEqual([{ module: "ui", owners: ["alice", "@acme/web"] }]);
  });
});

describe("changes only an Owner or Team Leader may approve", () => {
  it("touch a module without owners, or a contract without an owner", () => {
    expect(owned((a) => (a.modules.core.description = "x"))).toBeNull();
    const rules = { [ARCH_FILE_PATH]: text(base()) };
    expect(ownedChange(rules, rules, [contractLabel("api/core.yaml")])).toBeNull();
    expect(ownedChange(rules, rules, [contractLabel("api/none.yaml")])).toBeNull();
    expect(ownedChange(rules, rules, [contractLabel("api/unknown.yaml")])).toBeNull();
  });

  it("change who owns what, or which files a module holds", () => {
    expect(owned((a) => a.modules.ui.owners!.push("mallory"))).toBeNull();
    expect(owned((a) => delete a.modules.ui.owners)).toBeNull();
    expect(owned((a) => a.modules.ui.paths.push("src/**"))).toBeNull();
    expect(owned((a) => (a.modules.extra = { paths: ["x/**"] }))).toBeNull();
  });

  it("change the layers, exceptions, contracts or anything else", () => {
    expect(owned((a) => a.layers.reverse())).toBeNull();
    expect(owned((a) => a.contracts!.push({ path: "api/new.yaml", owner: "ui" }))).toBeNull();
    expect(owned((a) => (a.ignore = ["**"]))).toBeNull();
    expect(owned((a) => a.exceptions.push({ rule: "L", file: "src/ui/a.ts", reason: "r" } as never))).toBeNull();
  });

  it("change a rule that is about more than one module, or move one from a module to another", () => {
    expect(owned((a) => a.rules.push({ id: "D", type: "deny_dependency", from: "ui", to: "data", ...words } as Rule))).toBeNull();
    expect(owned((a) => a.rules.push({ id: "E", type: "deny_external", module: "*", packages: ["x"], ...words }))).toBeNull();
    expect(owned((a) => a.rules.push({ id: "E", type: "deny_external", module: "ui", packages: ["x"], except: ["data"], ...words }))).toBeNull();
    expect(owned((a) => a.rules.push({ id: "E", type: "naming", module: "ui", files: "*", style: "kebab", org: { org: "acme", version: 1 }, ...words } as Rule))).toBeNull();
    expect(owned((a) => a.rules.splice(0, 1))).toBeNull();
    // Moving a rule from their module to another needs the owners of both.
    expect(owned((a) => ((a.rules[2] as { module: string }).module = "ui"))).toEqual([
      { module: "data", owners: ["bob"] },
      { module: "ui", owners: ["alice", "@acme/web"] },
    ]);
    expect(owned((a) => ((a.rules[2] as { module: string }).module = "core"))).toBeNull();
  });

  it("change other protected files, or rules that cannot be read", () => {
    expect(owned((a) => (a.modules.ui.description = "x"), ["voxium/baseline.json"])).toBeNull();
    expect(ownedChange({ [ARCH_FILE_PATH]: text(base()) }, { [ARCH_FILE_PATH]: "{ not json" }, [ARCH_FILE_PATH])).toBeNull();
    expect(ownedChange({ [ARCH_FILE_PATH]: "{ not json" }, { [ARCH_FILE_PATH]: text(base()) }, [ARCH_FILE_PATH])).toBeNull();
    expect(ownedChange({}, {}, [])).toBeNull();
  });

  it("take owners from the base, so a change cannot name its author an owner and approve", () => {
    const before = base();
    delete before.modules.core.owners;
    const after = base();
    after.modules.core.owners = ["mallory"];
    after.modules.core.description = "x";
    expect(ownedChange({ [ARCH_FILE_PATH]: text(before) }, { [ARCH_FILE_PATH]: text(after) }, [ARCH_FILE_PATH])).toBeNull();
  });
});

describe("owners in the rules", () => {
  const withOwners = (owners: unknown) => {
    const a = base();
    (a.modules.ui as { owners: unknown }).owners = owners;
    return validateArchitecture(a);
  };

  it("are GitHub logins or teams, or GitLab usernames or groups", () => {
    expect(withOwners(["alice", "@alice", "a-b", "acme/web", "@acme/web.team_1"]).ok).toBe(true);
    expect(withOwners(["jane.doe", "@john_doe", "_x", "@acme/web/payments"]).ok).toBe(true);
    for (const bad of [["-alice"], ["a--b"], ["a b"], ["@acme/"], ["acme/../x"], ["acme//x"], ["../x"], ["a/b?c"], ["."], [""], [1], "alice", ["x".repeat(256)]]) expect(withOwners(bad).ok, JSON.stringify(bad)).toBe(false);
    expect(withOwners(Array.from({ length: 21 }, (_, i) => `u${i}`)).ok).toBe(false);
  });

  it("are matched by login without case or @, and teams by organization and slug", () => {
    expect(ownerIsLogin("@Alice", "alice")).toBe(true);
    expect(ownerIsLogin("acme/alice", "alice")).toBe(false);
    expect(ownerTeam("@acme/web")).toEqual(["acme", "web"]);
    expect(ownerTeam("alice")).toBeNull();
  });
});
