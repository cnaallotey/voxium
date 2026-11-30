import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { database, type Sqlite } from "./test-db";
import type { D1Database } from "./d1";

let db: D1Database;
let raw: Sqlite;
let me: object | null = null;
/** What GitHub says of each login's membership of the organization right now; missing is a 404. */
let standing: Record<string, "admin" | "member"> = {};
let githubDown = false;

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock("./auth", () => ({ currentUser: async () => me }));
vi.mock("./env", () => ({
  getEnv: () => ({ DB: db, APP_URL: "https://vx.test", SESSION_SECRET: "session-secret", GITHUB_APP_ID: "1", GITHUB_APP_PRIVATE_KEY: "k" }),
  waitUntil: () => {},
}));
vi.mock("./github", async (original) => ({
  ...(await original<typeof import("./github")>()),
  getInstallationToken: async () => {
    if (githubDown) throw new Error("github down");
    return "t";
  },
}));

const { orgAnalytics } = await import("./analytics");
const { default: GitlabProjectPage } = await import("../app/(app)/gitlab/[id]/page");
const { default: AnalyticsPage } = await import("../app/(app)/orgs/[id]/analytics/page");
const { default: OrgSettingsPage } = await import("../app/(app)/orgs/[id]/settings/page");

const ids: Record<string, number> = { boss: 501, dev: 502, outsider: 503 };
const user = (login: string) => raw.prepare("SELECT * FROM users WHERE login = ?").all(login)[0] as object;
const html = async (p: Promise<JSX.Element>) => renderToStaticMarkup(await p);
const project = () => html(GitlabProjectPage({ params: Promise.resolve({ id: "1" }), searchParams: Promise.resolve({}) }));

beforeEach(() => {
  ({ db, raw } = database());
  me = null;
  githubDown = false;
  standing = { boss: "admin", dev: "member" };
  raw.exec("INSERT INTO orgs (id, installation_id, account_login, account_type) VALUES (1, 3, 'o', 'Organization')");
  for (const [login, gid] of Object.entries(ids)) {
    raw.prepare("INSERT INTO users (github_id, login) VALUES (?, ?)").run(gid, login);
    // An outside collaborator has a membership row too, from the repositories shared with them.
    raw.prepare("INSERT INTO memberships (user_id, org_id, role, state) SELECT id, 1, ?, 'active' FROM users WHERE login = ?").run(login === "boss" ? "owner" : "member", login);
  }
  raw.exec("INSERT INTO gitlab_projects (id, org_id, host, project_id, path, default_branch, token_enc, hook_secret_hash) VALUES (1, 1, 'https://gitlab.com', 7, 'g/secret', 'main', 'x', 'y')");
  raw.exec(
    "INSERT INTO gitlab_snapshots (gl_project_id, commit_sha, complete, new_count, baseline_count, excepted_count, warn_count, snapshot_json) VALUES (1, 'c', 1, 4, 40, 0, 0, '{\"modules\":[],\"edges\":[],\"rules\":[],\"exceptions\":[],\"overrides\":[],\"totals\":{}}')",
  );
  raw.exec("INSERT INTO gitlab_checks (gl_project_id, mr_iid, head_sha, target_branch, state, description, summary_json) VALUES (1, 3, 'h', 'main', 'failure', 'Secret finding', '{\"state\":\"failure\",\"description\":\"Secret finding\",\"newViolations\":[]}')");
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

describe("a GitLab project", () => {
  it("is shown to the people GitHub confirms are the organization's, at that moment", async () => {
    me = user("dev");
    expect(await project()).toContain("g/secret");
    me = user("boss");
    expect(await project()).toContain("Secret finding");
  });

  it("is not shown to an outside collaborator, whatever the role on record, nor to anyone when GitHub cannot say", async () => {
    me = user("outsider");
    await expect(project()).rejects.toThrow("NOT_FOUND");
    // A member who left the organization on GitHub, before the membership row was refreshed.
    me = user("dev");
    delete standing.dev;
    await expect(project()).rejects.toThrow("NOT_FOUND");
    standing.dev = "member";
    githubDown = true;
    await expect(project()).rejects.toThrow("NOT_FOUND");
  });

  it("counts in analytics and is listed in settings only for the organization's people", async () => {
    const dev = user("dev") as { id: number };
    expect((await orgAnalytics(db, dev.id, 1)).sources).toBe(0);
    expect((await orgAnalytics(db, dev.id, 1, new Date(), { gitlab: true })).now).toMatchObject({ debt: 40, fresh: 4 });
    const pages = async () => ({
      analytics: await html(AnalyticsPage({ params: Promise.resolve({ id: "1" }) })),
      settings: await html(OrgSettingsPage({ params: Promise.resolve({ id: "1" }), searchParams: Promise.resolve({}) } as never)),
    });
    me = user("dev");
    const member = await pages();
    expect(member.analytics).toContain("g/secret");
    expect(member.settings).toContain("g/secret");
    me = user("outsider");
    const outside = await pages();
    expect(outside.analytics).not.toContain("g/secret");
    expect(outside.settings).not.toContain("g/secret");
  });
});

describe("analytics", () => {
  it("add up an organization with more repositories than D1 takes bound parameters", async () => {
    const dev = user("dev") as { id: number };
    const n = 150;
    for (let i = 1; i <= n; i++) {
      raw.prepare("INSERT INTO repos (id, org_id, github_repo_id, full_name, status) VALUES (?, 1, ?, ?, 'active')").run(i, 9000 + i, `o/r${i}`);
      raw.prepare("INSERT INTO repo_access (user_id, repo_id, level) VALUES (?, ?, 'read')").run(dev.id, i);
      raw
        .prepare("INSERT INTO snapshots (repo_id, commit_sha, complete, new_count, baseline_count, excepted_count, warn_count, snapshot_json, created_at) VALUES (?, 'c', 1, 1, 2, 0, 0, ?, datetime('now', '-1 day'))")
        .run(i, JSON.stringify({ modules: [], edges: [], rules: [], exceptions: [], overrides: [], totals: {} }));
      raw.prepare("INSERT INTO analyses (repo_id, kind, summary_json, created_at) VALUES (?, 'pr_check', '{\"state\":\"success\"}', datetime('now', '-1 day'))").run(i);
    }
    // As D1 does: a query with more than 100 bound parameters is refused.
    const strict: D1Database = {
      prepare: (sql) => {
        const st = db.prepare(sql);
        const guard = (s: typeof st): typeof st => ({ ...s, bind: (...v: unknown[]) => {
          if (v.length > 100) throw new Error("too many SQL variables");
          return guard(s.bind(...v));
        } });
        return guard(st);
      },
      batch: db.batch,
    };
    const a = await orgAnalytics(strict, dev.id, 1);
    expect(a.sources).toBe(n);
    expect(a.now).toMatchObject({ debt: 2 * n, fresh: n });
    expect(a.checks30).toBe(n);
    expect(a.passRate30).toBe(1);
  });
});
