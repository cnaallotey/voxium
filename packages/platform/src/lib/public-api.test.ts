import { beforeEach, describe, expect, it, vi } from "vitest";
import type { D1Database } from "./d1";
import { database, type Sqlite } from "./test-db";

let db: D1Database;
let raw: Sqlite;
const world = { owner: true, github: "up" as "up" | "down", reads: 0, arch: "" };
const ARCH = JSON.stringify({
  version: 1,
  modules: { ui: { paths: ["src/ui/**"], description: "Pages" }, data: { paths: ["src/data/**"] } },
  layers: ["ui", "data"],
  rules: [{ id: "LAYER01", type: "layers", severity: "block", description: "d", rationale: "r" }],
  exceptions: [],
});

vi.mock("./env", () => ({ getEnv: () => ({ DB: db, APP_URL: "https://vx.test", SESSION_SECRET: "s" }), waitUntil: () => {} }));
vi.mock("./open-org", () => ({
  openOwnedOrg: async (id: string) => (world.owner && id === "1" ? { user: { id: 1, login: "boss" }, org: { id: 1, account_login: "acme", account_type: "Organization" }, token: "t" } : null),
}));
vi.mock("./github", async (original) => ({
  ...(await original<typeof import("./github")>()),
  getInstallationToken: async () => {
    world.reads++;
    if (world.github === "down") throw new Error("down");
    return "t";
  },
  getBranchSha: async () => "c0ffee",
  getFileAtRef: async () => world.arch || null,
}));

const { createToken, hashToken, tokenFromRequest } = await import("./api-tokens");
const { clearSpent, createOrgToken, listOrgTokens, MAX_ORG_TOKENS, orgTokenFromRequest, REQUESTS_PER_HOUR, revokeOrgToken } = await import("./org-tokens");
const { clearRulesCache } = await import("./public-api");
const { metered } = await import("./digest");
const api = await import("../app/api/v1/[...path]/route");
const { POST: report } = await import("../app/api/v1/agent-report/route");
const { POST: mcp } = await import("../app/api/mcp/route");
const { POST: manage } = await import("../app/api/orgs/[id]/api-tokens/route");

const bearer = (token: string, url = "https://vx.test/x", init: RequestInit = {}) => new Request(url, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });
async function get(token: string, path: string) {
  const url = new URL(`https://vx.test/api/v1/${path}`);
  const res = await api.GET(bearer(token, url.href) as never, { params: Promise.resolve({ path: url.pathname.split("/").slice(3) }) });
  return { status: res.status, headers: res.headers, body: (await res.json()) as any };
}
const orgToken = async (org = 1, repos: Parameters<typeof createOrgToken>[1]["repos"] = null, days = 30, now = new Date()) => (await createOrgToken(db, { org_id: org, name: "t", days, created_by: 1, repos }, now))!.token;
const violation = (i: number) => ({ id: `v${i}`, ruleId: "LAYER01", severity: "block", file: `src/f${i}.ts`, line: i + 1, message: "SECRETCODE", fix: "SECRETCODE", rationale: "r" });
const summary = (n: number) => JSON.stringify({ state: n ? "failure" : "success", newViolations: Array.from({ length: n }, (_, i) => violation(i)), baselineCount: 4, approvedBy: null, complete: true });

beforeEach(() => {
  ({ db, raw } = database());
  clearSpent();
  clearRulesCache();
  Object.assign(world, { owner: true, github: "up", reads: 0, arch: ARCH });
  raw.exec(`INSERT INTO orgs (id, installation_id, account_login, account_type) VALUES (1, 3, 'acme', 'Organization'), (2, 4, 'rival', 'Organization');
    INSERT INTO users (id, github_id, login) VALUES (1, 11, 'boss');
    INSERT INTO repos (id, org_id, github_repo_id, full_name, status, is_private) VALUES (1, 1, 501, 'acme/a', 'active', 1), (2, 1, 502, 'acme/b', 'connected', 0), (3, 2, 503, 'rival/x', 'active', 1);
    INSERT INTO gitlab_projects (id, org_id, host, project_id, path, default_branch, token_enc, hook_secret_hash) VALUES (1, 1, 'https://gitlab.com', 7, 'g/one', 'main', 'x', 'y'), (2, 2, 'https://gitlab.com', 8, 'r/two', 'main', 'x', 'y');
    INSERT INTO bitbucket_repos (id, org_id, workspace, repo_uuid, full_name, default_branch, token_enc, hook_secret_enc, connected_by) VALUES (1, 1, 'w', '{u}', 'w/r', 'main', 'x', 'y', 1);`);
  const check = raw.prepare("INSERT INTO analyses (repo_id, kind, commit_sha, pr_number, new_violations, summary_json) VALUES (?, 'pr_check', ?, ?, ?, ?)");
  check.run(1, "aaa", 5, 130, summary(130));
  check.run(1, "bbb", 6, 0, summary(0));
  check.run(3, "ccc", 5, 1, summary(1));
  raw.prepare("INSERT INTO gitlab_checks (gl_project_id, mr_iid, head_sha, target_branch, state, description, summary_json) VALUES (1, 9, 'ddd', 'main', 'failure', 'd', ?)").run(summary(2));
  const proposal = raw.prepare("INSERT INTO proposals (repo_id, source, source_key, requester_github_id, requester_login, title, summary, rationale, status) VALUES (?, 'web', ?, 1, ?, ?, 's', 'r', ?)");
  for (let i = 1; i <= 5; i++) proposal.run(1, `k${i}`, "dana@acme.test", `p${i}`, i % 2 ? "pending" : "merged");
  proposal.run(3, "k", "eve", "RIVAL", "pending");
  const decision = raw.prepare("INSERT INTO decisions (github_repo_id, pr_number, kind, title, changes_json, head_sha, merged_at) VALUES (?, ?, 'approved', ?, '[\"one\"]', 'h', '2026-12-01T00:00:00Z')");
  for (let i = 1; i <= 3; i++) decision.run(501, i, `d${i}`);
  decision.run(503, 1, "RIVAL");
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("tokens of one kind", () => {
  it("never do the other kind's job", async () => {
    const org = await orgToken();
    const repo = (await createToken(db, { repo_id: 1, name: "r", days: 30, created_by: 1, mcp: true }))!.token;
    expect(org).toMatch(/^vxo_[A-Za-z0-9_-]{43}$/);
    expect(repo).toMatch(/^vxr_/);
    expect(await tokenFromRequest(db, bearer(org))).toBeNull();
    expect(await orgTokenFromRequest(db, bearer(repo))).toEqual({ ok: false, why: "invalid" });
    expect((await get(repo, "repositories")).status).toBe(401);
    const post = (token: string, url: string) => bearer(token, url, { method: "POST", body: "{}" }) as never;
    expect((await report(post(org, "https://vx.test/api/v1/agent-report"))).status).toBe(401);
    expect((await mcp(post(org, "https://vx.test/api/mcp"))).status).toBe(401);
    // Not with the prefix of the other, nor with a hash planted in the other's table.
    expect((await get(`vxo_${repo.slice(4)}`, "repositories")).status).toBe(401);
    raw.prepare("INSERT INTO org_api_tokens (org_id, name, token_hash, prefix, all_repos, expires_at) VALUES (1, 'x', ?, 'p', 1, '2099-01-01 00:00:00')").run(await hashToken(repo));
    expect((await get(repo, "repositories")).status).toBe(401);
  });

  it("stop when revoked or run out, and only their hash is kept", async () => {
    const token = await orgToken(1, null, 1);
    expect(JSON.stringify(raw.prepare("SELECT * FROM org_api_tokens").all())).not.toContain(token);
    expect(JSON.stringify(await listOrgTokens(db, 1))).not.toContain(await hashToken(token));
    expect((await orgTokenFromRequest(db, bearer(token), new Date(Date.now() + 2 * 86_400_000))).ok).toBe(false);
    expect((await get(token, "repositories")).status).toBe(200);
    expect(await revokeOrgToken(db, 2, 1)).toBeNull();
    expect(await revokeOrgToken(db, 1, 1)).toBe("t");
    expect((await get(token, "repositories")).status).toBe(401);
  });
});

describe("a token reaches", () => {
  it("only its own organization", async () => {
    const token = await orgToken(1);
    const list = await get(token, "repositories");
    expect(list.body.data.map((r: { id: string }) => r.id)).toEqual(["gh_1", "gh_2", "gl_1", "bb_1"]);
    expect(list.body.data[0]).toEqual({ id: "gh_1", host: "github", name: "acme/a", default_branch: "main", private: true, set_up: true, url: "https://vx.test/repos/1" });
    for (const path of ["gh_3", "gh_3/checks/latest", "gh_3/rules", "gh_3/proposals", "gh_3/decisions", "gh_3/checks/3/violations", "gl_2", "gl_2/checks/latest", "gl_2/rules"]) {
      const r = await get(token, `repositories/${path}`);
      expect([r.status, r.body.error.code], path).toEqual([404, "not_found"]);
      // Someone else's reads exactly as one that never was.
      expect(r.body).toEqual((await get(token, `repositories/${path.replace(/^(g.)_./, "$1_999")}`)).body);
    }
    // Another organization's check cannot be had through a repository of one's own.
    expect((await get(token, "repositories/gh_1/checks/3/violations")).status).toBe(404);
    expect(world.reads).toBe(0);
    expect((await get(await orgToken(2), "repositories")).body.data.map((r: { name: string }) => r.name)).toEqual(["rival/x", "r/two"]);
  });

  it("only the repositories it names, while they are the organization's", async () => {
    const token = await orgToken(1, [{ host: "github", id: 2 }, { host: "bitbucket", id: 1 }, { host: "github", id: 3 }]);
    expect((await get(token, "repositories")).body.data.map((r: { id: string }) => r.id)).toEqual(["gh_2", "bb_1"]);
    expect((await get(token, "repositories/gh_1/proposals")).status).toBe(404);
    expect((await get(token, "repositories/gh_3")).status).toBe(404);
    // The same number on another host is another repository.
    expect((await get(token, "repositories/gl_1")).status).toBe(404);
    raw.exec("UPDATE repos SET org_id = 2 WHERE id = 2");
    expect((await get(token, "repositories/gh_2")).status).toBe(404);
  });
});

describe("the API", () => {
  it("says how the default branch was when last analysed completely, on every host", async () => {
    const token = await orgToken();
    for (const [ref, table, owner] of [["gh_1", "snapshots", "repo_id"], ["gl_1", "gitlab_snapshots", "gl_project_id"], ["bb_1", "bitbucket_snapshots", "bb_repo_id"]]) {
      expect((await get(token, `repositories/${ref}`)).body.default_branch_state).toBeNull();
      raw.exec(`INSERT INTO ${table} (${owner}, commit_sha, complete, new_count, baseline_count, excepted_count, warn_count, snapshot_json, created_at) VALUES
        (1, 'good', 1, 2, 3, 0, 1, '{}', '2026-12-01 10:00:00'), (1, 'partial', 0, 0, 0, 0, 0, '{}', '2026-12-02 10:00:00')`);
      expect((await get(token, `repositories/${ref}`)).body.default_branch_state).toEqual({ commit: "good", new_violations: 2, known_issues: 3, excepted: 0, warnings: 1, analysed_at: "2026-12-01T10:00:00Z" });
    }
  });

  it("gives the latest check of a repository or a pull request, and its violations in pages, without their words", async () => {
    const token = await orgToken();
    expect((await get(token, "repositories/gh_1/checks/latest")).body).toMatchObject({ pull_request: 6, result: "success", new_violations: 0, known_issues: 4, violations: { data: [], next_cursor: null } });
    const five = (await get(token, "repositories/gh_1/checks/latest?pull_request=5")).body;
    expect(five).toMatchObject({ id: 1, commit: "aaa", result: "failure", new_violations: 130, url: "https://vx.test/repos/1/pulls/5" });
    expect(five.violations.data).toHaveLength(100);
    expect(five.violations.data[0]).toEqual({ rule: "LAYER01", severity: "block", file: "src/f0.ts", line: 1 });
    const rest = (await get(token, `repositories/gh_1/checks/1/violations?cursor=${five.violations.next_cursor}`)).body;
    expect(rest.data.map((v: { line: number }) => v.line)).toEqual(Array.from({ length: 30 }, (_, i) => i + 101));
    expect(rest.next_cursor).toBeNull();
    expect(JSON.stringify([five, rest])).not.toContain("SECRETCODE");
    expect((await get(token, "repositories/gl_1/checks/latest")).body).toMatchObject({ pull_request: 9, new_violations: 2 });
    expect((await get(token, "repositories/bb_1/checks/latest")).body.error.code).toBe("not_found");
  });

  it("pages without missing or repeating anything", async () => {
    const token = await orgToken();
    const all = async (path: string, key: string) => {
      const out: unknown[] = [];
      let cursor: string | null = null;
      for (let i = 0; i < 20; i++) {
        const { body }: { body: any } = await get(token, `${path}${path.includes("?") ? "&" : "?"}limit=2${cursor ? `&cursor=${cursor}` : ""}`);
        expect(body.data.length).toBeLessThanOrEqual(2);
        out.push(...body.data.map((x: any) => x[key]));
        cursor = body.next_cursor;
        if (!cursor) return out;
      }
      throw new Error("no end");
    };
    expect(await all("repositories", "id")).toEqual(["gh_1", "gh_2", "gl_1", "bb_1"]);
    expect(await all("repositories/gh_1/proposals", "title")).toEqual(["p5", "p4", "p3", "p2", "p1"]);
    expect(await all("repositories/gh_1/proposals?status=merged", "title")).toEqual(["p4", "p2"]);
    expect(await all("repositories/gh_1/decisions", "title")).toEqual(["d3", "d2", "d1"]);
    expect((await get(token, "repositories/gl_1/decisions")).body).toEqual({ data: [], next_cursor: null });
    // A login that is an address is not given out.
    expect((await get(token, "repositories/gh_1/proposals")).body.data[0].requested_by).toBe("dana");
  });

  it("reads the rules where they live, and from memory for a minute", async () => {
    const token = await orgToken();
    const first = await get(token, "repositories/gh_1/rules");
    expect(first.body).toMatchObject({ commit: "c0ffee", layers: ["ui", "data"], modules: [{ name: "ui", paths: ["src/ui/**"], description: "Pages" }, { name: "data", description: null }], rules: [{ id: "LAYER01" }] });
    await get(token, "repositories/gh_1/rules");
    expect(world.reads).toBe(1);
    world.arch = "";
    expect((await get(token, "repositories/gh_2/rules")).body.error.code).toBe("not_set_up");
    world.github = "down";
    const down = await get(token, "repositories/gh_2/rules");
    expect([down.status, down.body.error.code]).toEqual([502, "upstream_unavailable"]);
  });

  it("answers every error in one shape", async () => {
    const token = await orgToken();
    const cases: Array<[string, number, string]> = [
      ["nothing", 404, "not_found"], ["repositories/1", 404, "not_found"], ["repositories/gh_1/nothing", 404, "not_found"], ["repositories?limit=0", 400, "invalid_request"], ["repositories?limit=101", 400, "invalid_request"],
      ["repositories?limit=x", 400, "invalid_request"], ["repositories?cursor=zz", 400, "invalid_request"], ["repositories?stauts=x", 400, "invalid_request"], ["repositories/gh_1/proposals?status=odd", 400, "invalid_request"],
      ["repositories/gh_1/proposals?cursor=-1", 400, "invalid_request"], ["repositories/gh_1/checks/latest?pull_request=0", 400, "invalid_request"],
    ];
    for (const [path, status, code] of cases) {
      const r = await get(token, path);
      expect([r.status, r.body], path).toEqual([status, { error: { code, message: expect.any(String) } }]);
      expect(r.headers.get("cache-control")).toBe("no-store");
    }
    const none = await api.GET(new Request("https://vx.test/api/v1/repositories", { headers: { cookie: "session=x" } }) as never, { params: Promise.resolve({ path: ["repositories"] }) });
    expect([none.status, (await none.json()).error.code]).toEqual([401, "unauthorized"]);
    expect(api.POST().status).toBe(405);
    raw.exec("DROP TABLE proposals");
    const broken = await get(token, "repositories/gh_1/proposals");
    expect([broken.status, broken.body.error.code]).toEqual([500, "internal_error"]);
    expect(JSON.stringify(broken.body)).not.toMatch(/SQL|table/);
  });
});

describe("the request limit", () => {
  it("counts by the hour, costs one query, and none once it is used up", async () => {
    const token = await orgToken();
    const now = new Date("2026-12-15T10:30:00Z");
    const first = await orgTokenFromRequest(db, bearer(token), now);
    expect(first).toMatchObject({ ok: true, rate: { limit: REQUESTS_PER_HOUR, remaining: REQUESTS_PER_HOUR - 1, reset: Date.parse("2026-12-15T11:00:00Z") / 1000 } });
    raw.exec(`UPDATE org_api_tokens SET window_count = ${REQUESTS_PER_HOUR - 1}`);
    const meter = metered(db);
    expect(await orgTokenFromRequest(meter.db, bearer(token), now)).toMatchObject({ ok: true, rate: { remaining: 0 } });
    expect(meter.used()).toBe(1);
    expect(await orgTokenFromRequest(meter.db, bearer(token), now)).toMatchObject({ ok: false, why: "limited", rate: { remaining: 0 } });
    expect(await orgTokenFromRequest(meter.db, bearer(token), now)).toMatchObject({ ok: false, why: "limited" });
    expect(meter.used()).toBe(2);
    // Another Worker, with nothing in memory, refuses too; another token does not; and the next hour starts again.
    clearSpent();
    expect((await orgTokenFromRequest(db, bearer(token), now)).ok).toBe(false);
    expect((await orgTokenFromRequest(db, bearer(await orgToken()), now)).ok).toBe(true);
    expect(await orgTokenFromRequest(db, bearer(token), new Date("2026-12-15T11:00:00Z"))).toMatchObject({ ok: true, rate: { remaining: REQUESTS_PER_HOUR - 1 } });
  });

  it("says when to come back", async () => {
    const token = await orgToken();
    raw.exec(`UPDATE org_api_tokens SET window_start = ${Math.floor(Date.now() / 3_600_000)}, window_count = ${REQUESTS_PER_HOUR}`);
    const r = await get(token, "repositories");
    expect([r.status, r.body.error.code]).toEqual([429, "rate_limited"]);
    expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(r.headers.get("x-ratelimit-remaining")).toBe("0");
  });
});

describe("managing API tokens", () => {
  const form = async (fields: Array<[string, string]>) => {
    const req = new Request("https://vx.test/api/orgs/1/api-tokens", { method: "POST", headers: { origin: "https://vx.test", "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });
    const res = await manage(req as never, { params: Promise.resolve({ id: "1" }) });
    const to = res.headers.get("location");
    return { res, error: to && new URL(to).searchParams.get("error") };
  };
  const base: Array<[string, string]> = [["action", "create"], ["name", "Grafana"], ["days", "90"]];

  it("is for an Owner, shows the token once, and is logged without it", async () => {
    world.owner = false;
    expect((await form([...base, ["scope", "all"]])).error).toMatch(/Only an Owner/);
    world.owner = true;
    const { res } = await form([...base, ["scope", "chosen"], ["repo", "gh_1"]]);
    const token = /vxo_[A-Za-z0-9_-]{43}/.exec(await res.text())![0];
    expect((await get(token, "repositories")).body.data.map((r: { id: string }) => r.id)).toEqual(["gh_1"]);
    await form([["action", "revoke"], ["token", "1"]]);
    expect((await get(token, "repositories")).status).toBe(401);
    const log = raw.prepare("SELECT action, detail FROM audit_log").all() as Array<{ action: string; detail: string }>;
    expect(log.map((l) => l.action)).toEqual(["api_token_created", "api_token_revoked"]);
    expect(JSON.stringify(log)).not.toContain(token);
  });

  it("refuses repositories of another organization, no choice, odd lifetimes, and too many tokens", async () => {
    expect((await form([...base, ["scope", "chosen"], ["repo", "gh_1"], ["repo", "gh_3"]])).error).toMatch(/not this organization's/);
    expect((await form([...base, ["scope", "chosen"]])).error).toMatch(/Choose 1 to/);
    expect((await form(base)).error).toMatch(/which repositories/);
    expect((await form([["action", "create"], ["name", "x1"], ["days", "9999"], ["scope", "all"]])).error).toMatch(/how long/);
    expect(await listOrgTokens(db, 1)).toEqual([]);
    for (let i = 0; i < MAX_ORG_TOKENS; i++) await orgToken();
    expect((await form([...base, ["scope", "all"]])).error).toMatch(/already/);
  });
});
