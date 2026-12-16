import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Architecture, Snapshot } from "@voxium/core";
import { database, type Sqlite } from "./test-db";
import type { D1Database } from "./d1";

let db: D1Database;
let raw: Sqlite;
let me: object | null = null;
/** What GitHub says of each login's membership of the organization right now; missing is a 404. */
let standing: Record<string, "admin" | "member"> = {};
/** With Chargebee set, the plans are enforced. */
let billing = false;
const env = () => ({ DB: db, APP_URL: "https://vx.test", SESSION_SECRET: "s", GITHUB_APP_ID: "1", GITHUB_APP_PRIVATE_KEY: "k", ...(billing ? { CHARGEBEE_SITE: "x", CHARGEBEE_API_KEY: "y" } : {}) });

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock("./auth", () => ({ currentUser: async () => me }));
vi.mock("./env", () => ({ getEnv: () => env(), waitUntil: () => {} }));
vi.mock("./github", async (original) => ({ ...(await original<typeof import("./github")>()), getInstallationToken: async () => "t" }));

const { runHostAdvisory } = await import("./host-advisory");
const { claimBitbucketReview } = await import("./bitbucket-store");
const { HostAgentsPage, HostDiagramPage, HostDriftPage } = await import("../components/host-pages");
const { default: BitbucketPage } = await import("../app/(app)/bitbucket/[id]/page");
const { default: GitlabPage } = await import("../app/(app)/gitlab/[id]/page");
const { default: OrgAgentsPage } = await import("../app/(app)/orgs/[id]/agents/page");
const { default: AnalyticsPage } = await import("../app/(app)/orgs/[id]/analytics/page");
const { POST: bitbucketPost } = await import("../app/api/orgs/[id]/bitbucket/route");

const ids: Record<string, number> = { boss: 501, dev: 502, outsider: 503 };
const user = (login: string) => raw.prepare("SELECT * FROM users WHERE login = ?").all(login)[0] as object;
const html = async (p: Promise<JSX.Element>) => renderToStaticMarkup(await p);
const at = { params: Promise.resolve({ id: "1" }), searchParams: Promise.resolve({}) };
const PAGES = {
  overview: { gitlab: () => html(GitlabPage(at)), bitbucket: () => html(BitbucketPage(at)) },
  trend: { gitlab: () => html(HostDriftPage({ host: "gitlab", ...at })), bitbucket: () => html(HostDriftPage({ host: "bitbucket", ...at })) },
  agents: { gitlab: () => html(HostAgentsPage({ host: "gitlab", ...at })), bitbucket: () => html(HostAgentsPage({ host: "bitbucket", ...at })) },
  map: { gitlab: () => html(HostDiagramPage({ host: "gitlab", ...at })), bitbucket: () => html(HostDiagramPage({ host: "bitbucket", ...at })) },
};
const SNAPSHOT: Snapshot = {
  modules: [{ name: "screens", files: 3, layer: 0, debt: 40 }, { name: "storage", files: 2, layer: 1, debt: 0 }],
  edges: [{ from: "screens", to: "storage", imports: 4, violating: 0 }],
  rules: [], exceptions: [], overrides: [], orgVersion: null, truncated: false,
  totals: { files: 5, modules: 2, new: 4, baseline: 40, excepted: 0, warn: 0, edges: 1 },
};

beforeEach(() => {
  ({ db, raw } = database());
  me = null;
  billing = false;
  standing = { boss: "admin", dev: "member" };
  raw.exec("INSERT INTO orgs (id, installation_id, account_login, account_type) VALUES (1, 3, 'o', 'Organization')");
  for (const [login, gid] of Object.entries(ids)) {
    raw.prepare("INSERT INTO users (github_id, login) VALUES (?, ?)").run(gid, login);
    raw.prepare("INSERT INTO memberships (user_id, org_id, role, state) SELECT id, 1, ?, 'active' FROM users WHERE login = ?").run(login === "boss" ? "owner" : "member", login);
  }
  raw.exec("INSERT INTO gitlab_projects (id, org_id, host, project_id, path, default_branch, token_enc, hook_secret_hash) VALUES (1, 1, 'https://gitlab.com', 7, 'g/app', 'main', 'x', 'y')");
  raw.exec("INSERT INTO bitbucket_repos (id, org_id, repo_uuid, workspace, full_name, default_branch, token_enc, hook_secret_enc) VALUES (1, 1, '{r}', 'ws', 'ws/app', 'main', 'x', 'y')");
  for (const [t, owner] of [["gitlab_snapshots", "gl_project_id"], ["bitbucket_snapshots", "bb_repo_id"]]) {
    raw.prepare(`INSERT INTO ${t} (${owner}, commit_sha, complete, new_count, baseline_count, excepted_count, warn_count, snapshot_json) VALUES (1, 'abcdef1234', 1, 4, 40, 0, 0, ?)`).run(JSON.stringify(SNAPSHOT));
  }
  const summary = JSON.stringify({ state: "failure", description: "Upward import", newViolations: [{ ruleId: "LAYER01", file: "a.ts", line: 1, message: "Upward import" }] });
  raw.prepare("INSERT INTO gitlab_checks (gl_project_id, mr_iid, head_sha, target_branch, state, description, summary_json, agent, agent_signal) VALUES (1, 3, 'h', 'main', 'failure', 'd', ?, 'claude', 'commit')").run(summary);
  raw.prepare("INSERT INTO bitbucket_checks (bb_repo_id, pr_id, head_sha, target_branch, state, description, summary_json, agent, agent_signal) VALUES (1, 3, 'h', 'main', 'failure', 'd', ?, 'cursor', 'commit')").run(summary);
  vi.stubGlobal("fetch", async (url: string) => {
    const m = url.match(/^https:\/\/api\.github\.com\/orgs\/o\/memberships\/(\w+)$/);
    if (!m) return new Response(JSON.stringify({ message: `unexpected ${url}` }), { status: 500 });
    const role = standing[m[1]];
    return role ? new Response(JSON.stringify({ state: "active", role, user: { id: ids[m[1]] } })) : new Response("{}", { status: 404 });
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe.each(["gitlab", "bitbucket"] as const)("the pages of a repository on %s", (host) => {
  it("show its main branch, its trend, its map and the agents that opened its pull requests", async () => {
    me = user("dev");
    expect(await PAGES.overview[host]()).toMatch(/Known issues[\s\S]*40[\s\S]*abcdef1/);
    expect(await PAGES.trend[host]()).toContain("abcdef1");
    const map = await PAGES.map[host]();
    expect(map).toContain("screens");
    expect(map).toContain("storage");
    expect(await PAGES.agents[host]()).toContain(host === "gitlab" ? "Claude Code" : "Cursor");
    expect(await PAGES.agents[host]()).not.toContain(host === "gitlab" ? "Cursor broke" : "Claude Code broke");
  });

  it("are for the people GitHub confirms are the organization's, whatever the role on record", async () => {
    me = user("outsider");
    for (const page of Object.values(PAGES)) await expect(page[host]()).rejects.toThrow("NOT_FOUND");
    me = user("dev");
    delete standing.dev;
    for (const page of Object.values(PAGES)) await expect(page[host]()).rejects.toThrow("NOT_FOUND");
    me = null;
    for (const page of Object.values(PAGES)) await expect(page[host]()).rejects.toThrow("REDIRECT /signin");
  });

  it("say so when nothing was analysed yet", async () => {
    raw.exec(`DELETE FROM ${host}_snapshots`);
    me = user("dev");
    expect(await PAGES.overview[host]()).toContain("Not checked yet");
    expect(await PAGES.trend[host]()).toContain("No analysis yet");
    expect(await PAGES.map[host]()).toContain("No map yet");
  });
});

describe("an organization's reports", () => {
  it("count GitLab and Bitbucket for its people only", async () => {
    me = user("dev");
    const agents = await html(OrgAgentsPage(at));
    expect(agents).toContain("Claude Code");
    expect(agents).toContain("Cursor");
    expect(await html(AnalyticsPage(at))).toContain("ws/app");
    me = user("outsider");
    expect(await html(OrgAgentsPage(at))).not.toMatch(/Claude Code|Cursor/);
    expect(await html(AnalyticsPage(at))).not.toContain("ws/app");
  });
});

describe("the advisory review of a Bitbucket repository", () => {
  const set = async (action: string) => {
    const req = new Request("https://vx.test/api", { method: "POST", headers: { origin: "https://vx.test", "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ action, repo_id: "1" }).toString() });
    const res = await (bitbucketPost as unknown as (r: never, c: never) => Promise<Response>)(req as never, { params: Promise.resolve({ id: "1" }) } as never);
    return new URL(res.headers.get("location")!).searchParams.get("error");
  };
  const on = () => (raw.prepare("SELECT advisory_enabled AS n FROM bitbucket_repos").all()[0] as { n: number }).n;

  it("is turned on by an Owner or Team Leader, on the Team plan, and off on any plan", async () => {
    me = user("dev");
    expect(await set("advisory_on")).toMatch(/Only an Owner or Team Leader/);
    me = user("boss");
    billing = true;
    expect(await set("advisory_on")).toMatch(/needs the Team plan/);
    expect(on()).toBe(0);
    raw.exec("INSERT INTO org_billing (org_id, customer_id, subscription_id, status, plan) VALUES (1, 'c', 's', 'active', 'team')");
    expect(await set("advisory_on")).toBeNull();
    expect(on()).toBe(1);
    raw.exec("DELETE FROM org_billing");
    expect(await set("advisory_off")).toBeNull();
    expect(on()).toBe(0);
  });

  const base = { version: 1, modules: {}, layers: [], rules: [{ id: "A1", type: "advisory", severity: "warn", description: "Small.", rationale: "r" }], exceptions: [] } as unknown as Architecture;
  const answer = async () => ({ text: JSON.stringify({ findings: [] }), refused: false });
  const run = async (sha: string, arch: Architecture = base, call: unknown = answer) => {
    const comments: string[] = [];
    const host = { orgId: 1, name: "ws/app", claim: () => claimBitbucketReview(db, 1, sha, 2), diff: async () => [{ filename: "a.ts", patch: "@@ -1 +1 @@\n+x" }], comment: async (b: string) => void comments.push(b) };
    return { result: await runHostAdvisory(env() as never, host, sha, arch, call as never), comments };
  };

  it("runs once a commit, within the daily cap, and not without advisory rules or a key", async () => {
    expect((await run("a", { ...base, rules: [] })).result).toBeNull();
    expect((await run("a", base, null)).result).toBeNull();
    expect((await run("a")).result).toMatchObject({ ok: true });
    expect(await run("a")).toEqual({ result: null, comments: [] });
    expect((await run("b")).result).toMatchObject({ ok: true });
    expect(await run("c")).toEqual({ result: null, comments: [] });
  });

  it("stops when the plan's reviews of the month are used, counting those on Bitbucket, and the comment says so", async () => {
    billing = true;
    raw.exec("INSERT INTO org_billing (org_id, customer_id, subscription_id, status, plan) VALUES (1, 'c', 's', 'active', 'team')");
    const add = raw.prepare("INSERT INTO bitbucket_advisory_runs (bb_repo_id, head_sha) VALUES (1, ?)");
    for (let i = 0; i < 300; i++) add.run(`old${i}`);
    const call = vi.fn(answer);
    const { result, comments } = await run("new", base, call);
    expect(result).toMatchObject({ ok: false });
    expect(call).not.toHaveBeenCalled();
    expect(comments).toEqual([expect.stringContaining("has used the 300 AI reviews")]);
  });
});
