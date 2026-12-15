import { gzipSync } from "node:zlib";
import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildSetupFiles, type Architecture } from "@voxium/core";
import { database, type Sqlite } from "./test-db";
import type { D1Database } from "./d1";

let db: D1Database;
let raw: Sqlite;
let pending: Promise<unknown>[] = [];
let manager = true;

vi.mock("./env", () => ({
  getEnv: () => ({ DB: db, APP_URL: "https://vx.test", SESSION_SECRET: "session-secret", GITHUB_APP_ID: "1", GITHUB_APP_PRIVATE_KEY: "k" }),
  waitUntil: (p: Promise<unknown>) => void pending.push(p),
}));
// Who may connect projects is GitHub's to say, and tested with the other organization routes.
vi.mock("./open-org", () => ({
  openManagedOrg: async () => (manager ? { org: { id: 1, account_login: "o" }, user: { id: 1, login: "lead" }, role: "team_leader" } : null),
}));

const { gitlabBase } = await import("./gitlab");
const { POST: connectPost } = await import("../app/api/orgs/[id]/gitlab/route");
const { POST: hookPost } = await import("../app/api/gitlab/hook/[pid]/route");

const HOST = "https://gitlab.example.com";
const TOKEN = "glpat-abcdefghijklmnopqrstuv";
const arch: Architecture = {
  version: 1,
  modules: { ui: { paths: ["src/ui/**"] }, data: { paths: ["src/data/**"] } },
  layers: ["ui", "data"],
  rules: [{ id: "L1", type: "layers", severity: "block", description: "Down.", rationale: "UI on top." }],
  exceptions: [],
};
const setup = buildSetupFiles({ arch, baseline: [] });
const main: Record<string, string> = {
  "src/ui/page.ts": `import "../data/repo";\n`,
  "src/data/repo.ts": `export const repo = 1;\n`,
  "voxium/architecture.json": setup["voxium/architecture.json"],
  "voxium/baseline.json": setup["voxium/baseline.json"],
};

interface World {
  commits: Record<string, Record<string, string>>;
  branches: Record<string, string>;
  mr: { iid: number; sha: string; target_branch: string; source_branch: string; state: string; title: string; author: { id: number; username: string }; web_url: string };
  access: Record<number, number>;
  /** Users GitLab says are bots: project and group access tokens. */
  bots: number[];
  /** Users whose lookup fails. */
  usersDown: number[];
  defaultBranch: string;
  /** Requests that wait until let go, by "METHOD path". */
  gates: Map<string, Promise<void>>;
  statuses: Array<{ sha: string; name: string; state: string; description: string }>;
  notes: Map<number, string>;
  hooks: Array<{ url: string; token: string }>;
  /** Paths whose archive copy differs from the commit, as export-subst would make it. */
  tampered: string[];
  calls: string[];
  next: number;
}
let w: World;

const blob = (s: string) => {
  const b = Buffer.from(s);
  return crypto.createHash("sha1").update(`blob ${b.length}\0`).update(b).digest("hex");
};
function tarEntry(name: string, body: string): Buffer {
  const data = Buffer.from(body);
  const h = Buffer.alloc(512);
  h.write(`p-sha-sha/${name}`, 0);
  h.write(`${data.length.toString(8).padStart(11, "0")}\0`, 124);
  h.write("0", 156);
  h.write("ustar", 257);
  h.fill(" ", 148, 156);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
  return Buffer.concat([h, data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
}

function gitlab() {
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(String(init.body)) : null;
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status });
    if (!url.startsWith(`${HOST}/api/v4/`)) return json({ message: `unexpected ${url}` }, 500);
    if ((init.headers as Record<string, string>)["PRIVATE-TOKEN"] !== TOKEN) return json({}, 401);
    const u = new URL(url);
    const p = decodeURIComponent(u.pathname.slice("/api/v4".length));
    w.calls.push(`${method} ${p}`);
    let m: RegExpMatchArray | null;
    const gate = w.gates.get(`${method} ${p}`);
    if (gate) await gate;
    if (p === "/projects/group/app" || p === "/projects/7") return json({ id: 7, path_with_namespace: "group/app", default_branch: w.defaultBranch, web_url: `${HOST}/group/app` });
    if ((m = p.match(/^\/users\/(\d+)$/))) {
      if (w.usersDown.includes(+m[1])) return json({ message: "down" }, 502);
      const bot = w.bots.includes(+m[1]);
      return json({ id: +m[1], username: bot ? `project_7_bot_${m[1]}` : `user${m[1]}`, state: "active", bot });
    }
    if (!p.startsWith("/projects/7/")) return json({}, 404);
    const r = p.slice("/projects/7".length);
    if ((m = r.match(/^\/repository\/branches\/(.+)$/))) return w.branches[m[1]] ? json({ commit: { id: w.branches[m[1]] } }) : json({}, 404);
    if ((m = r.match(/^\/repository\/files\/(.+)\/raw$/))) {
      const text = w.commits[u.searchParams.get("ref")!]?.[m[1]];
      return text === undefined ? json({}, 404) : new Response(text);
    }
    if (r === "/repository/tree") {
      const page = Number(u.searchParams.get("page"));
      const all = Object.entries(w.commits[u.searchParams.get("ref")!]).map(([path, c]) => ({ id: blob(c), type: "blob", path }));
      return json(all.slice((page - 1) * 100, page * 100));
    }
    if (r === "/repository/archive.tar.gz") {
      const files = w.commits[u.searchParams.get("sha")!];
      return new Response(gzipSync(Buffer.concat([...Object.entries(files).map(([f, c]) => tarEntry(f, w.tampered.includes(f) ? `${c}// changed` : c)), Buffer.alloc(1024)])));
    }
    if (r === "/repository/merge_base") return json({ id: w.branches.main });
    if (r === "/merge_requests/3") return json(w.mr);
    if (r.startsWith("/merge_requests/3/diffs")) return json([]);
    if ((m = r.match(/^\/statuses\/(\w+)$/)) && method === "POST") {
      w.statuses.push({ sha: m[1], ...body });
      return json({}, 201);
    }
    if (r === "/merge_requests/3/notes" && method === "POST") {
      w.notes.set(++w.next, body.body);
      return json({ id: w.next }, 201);
    }
    if ((m = r.match(/^\/merge_requests\/3\/notes\/(\d+)$/)) && method === "PUT") {
      if (!w.notes.has(+m[1])) return json({}, 404);
      w.notes.set(+m[1], body.body);
      return json({});
    }
    if ((m = r.match(/^\/members\/all\/(\d+)$/))) return w.access[+m[1]] ? json({ access_level: w.access[+m[1]] }) : json({}, 404);
    if (r === "/hooks" && method === "POST") {
      w.hooks.push({ url: body.url, token: body.token });
      return json({ id: 55 }, 201);
    }
    if (r === "/hooks/55" && method === "DELETE") return new Response(null, { status: 204 });
    return json({ message: `unexpected ${method} ${r}` }, 500);
  });
}

const settle = async () => {
  while (pending.length) await Promise.all(pending.splice(0));
};
async function form(handler: unknown, params: object, fields: Record<string, string>): Promise<URL> {
  const req = new Request("https://vx.test/api", { method: "POST", headers: { origin: "https://vx.test", "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });
  const res = await (handler as (r: never, c: never) => Promise<Response>)(req as never, { params: Promise.resolve(params) } as never);
  return new URL(res.headers.get("location")!);
}
async function hook(pid: number, secret: string, payload: object): Promise<number> {
  const req = new Request("https://vx.test/x", { method: "POST", headers: { "x-gitlab-token": secret, "content-type": "application/json" }, body: JSON.stringify(payload) });
  const res = await (hookPost as unknown as (r: never, c: never) => Promise<Response>)(req as never, { params: Promise.resolve({ pid: String(pid) }) } as never);
  await settle();
  return res.status;
}
const mrEvent = (action: string, extra: object = {}, user = { id: 10, username: "author" }) => ({
  object_kind: "merge_request",
  project: { id: 7 },
  user,
  object_attributes: { iid: 3, action, last_commit: { id: w.mr.sha }, ...extra },
});
const last = (name = "voxium/rules") => w.statuses.filter((s) => s.name === name && s.sha === w.mr.sha && s.state !== "running").at(-1);

async function connected(): Promise<{ id: number; secret: string }> {
  const to = await form(connectPost, { id: "1" }, { action: "connect", host: HOST, project: "group/app", token: TOKEN });
  expect(to.searchParams.get("error")).toBeNull();
  const id = Number(to.pathname.split("/").pop());
  return { id, secret: w.hooks.at(-1)!.token };
}
function pushTo(branch: string, files: Record<string, string>): string {
  const sha = `c${++w.next}`;
  w.commits[sha] = { ...w.commits[w.branches.main], ...files };
  w.branches[branch] = sha;
  return sha;
}

beforeEach(() => {
  ({ db, raw } = database());
  raw.exec("INSERT INTO orgs (id, installation_id, account_login, account_type) VALUES (1, 3, 'o', 'Organization')");
  raw.exec("INSERT INTO users (id, github_id, login) VALUES (1, 100, 'lead')");
  pending = [];
  manager = true;
  w = {
    commits: { m1: main },
    branches: { main: "m1" },
    mr: { iid: 3, sha: "m1", target_branch: "main", source_branch: "feature", state: "opened", title: "A change", author: { id: 10, username: "author" }, web_url: `${HOST}/group/app/-/merge_requests/3` },
    access: { 10: 30, 20: 40, 21: 30, 30: 40 },
    bots: [30],
    usersDown: [],
    defaultBranch: "main",
    gates: new Map(),
    statuses: [],
    notes: new Map(),
    hooks: [],
    tampered: [],
    calls: [],
    next: 100,
  };
  gitlab();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a GitLab instance's address", () => {
  it("is https on a public host name, and nothing that could reach a private network", () => {
    expect(gitlabBase("https://gitlab.com")).toBe("https://gitlab.com");
    expect(gitlabBase("https://GIT.example.com/gitlab/")).toBe("https://git.example.com/gitlab");
    expect(gitlabBase("https://git.example.com:443")).toBe("https://git.example.com");
    for (const bad of [
      "http://gitlab.com",
      "https://10.0.0.1",
      "https://0x7f.1",
      "https://[::1]",
      "https://localhost",
      "https://gitlab.internal",
      "https://user:pass@gitlab.com",
      "https://gitlab.com:8443",
      "https://gitlab.com/?x=1",
      "https://gitlab.com/#x",
      "https://gitlab",
      "javascript:alert(1)",
      "not a url",
    ])
      expect(gitlabBase(bad), bad).toBeNull();
  });
});

describe("GitLab projects", () => {
  it("are connected by a manager with a token, which is kept encrypted, and a webhook only Voxium knows the secret of", async () => {
    manager = false;
    expect((await form(connectPost, { id: "1" }, { action: "connect", host: HOST, project: "group/app", token: TOKEN })).pathname).toBe("/dashboard");
    manager = true;
    expect((await form(connectPost, { id: "1" }, { action: "connect", host: "http://gitlab.example.com", project: "group/app", token: TOKEN })).searchParams.get("error")).toMatch(/https/);
    expect((await form(connectPost, { id: "1" }, { action: "connect", host: HOST, project: "group/app", token: "glpat-wrongwrongwrongwrong" })).searchParams.get("error")).toMatch(/did not show that project/);
    const { id, secret } = await connected();
    expect(w.hooks[0].url).toBe(`https://vx.test/api/gitlab/hook/${id}`);
    const stored = JSON.stringify(raw.prepare("SELECT * FROM gitlab_projects").all());
    expect(stored).not.toContain(TOKEN);
    expect(stored).not.toContain(secret);
    expect((await form(connectPost, { id: "1" }, { action: "connect", host: HOST, project: "group/app", token: TOKEN })).searchParams.get("error")).toMatch(/connected already/);
    // A wrong secret, or an event about another project, does nothing.
    expect(await hook(id, "wrong", mrEvent("open"))).toBe(404);
    expect(await hook(id, secret, { ...mrEvent("open"), project: { id: 8 } })).toBe(200);
    expect(w.statuses).toEqual([]);
  });

  it("check a merge request by the rules of its target branch, with a status and one note", async () => {
    const { id, secret } = await connected();
    w.mr.sha = pushTo("feature", { "src/data/up.ts": `import "../ui/page";\n` });
    expect(await hook(id, secret, mrEvent("open"))).toBe(200);
    expect(last()).toMatchObject({ state: "failed" });
    expect([...w.notes.values()][0]).toContain("L1");
    expect([...w.notes.values()][0]).toContain(`${HOST}/group/app/-/blob/`);
    expect(raw.prepare("SELECT state, mr_iid FROM gitlab_checks").all()).toEqual([{ state: "failure", mr_iid: 3 }]);
    // Fixed: the same note says so.
    w.mr.sha = pushTo("feature", {});
    await hook(id, secret, mrEvent("update", { oldrev: "x" }));
    expect(last()).toMatchObject({ state: "success" });
    expect(w.notes.size).toBe(1);
    expect([...w.notes.values()][0]).toContain("no new violations");
  });

  it("let a change to the rules pass only with a Maintainer's approval of that exact commit, not the author's", async () => {
    const { id, secret } = await connected();
    const loose = { ...arch, rules: [] };
    w.mr.sha = pushTo("feature", { "voxium/architecture.json": JSON.stringify(loose) });
    await hook(id, secret, mrEvent("open"));
    expect(last()).toMatchObject({ state: "failed" });
    expect([...w.notes.values()][0]).toContain("Maintainer of the project other than its author");
    // The author approving, or a Developer, does not count.
    await hook(id, secret, mrEvent("approved", {}, { id: 10, username: "author" }));
    await hook(id, secret, mrEvent("approved", {}, { id: 21, username: "dev" }));
    expect(last()).toMatchObject({ state: "failed" });
    await hook(id, secret, mrEvent("approved", {}, { id: 20, username: "maint" }));
    expect(last()).toMatchObject({ state: "success" });
    // A new push needs a new approval.
    w.mr.sha = pushTo("feature", { "voxium/architecture.json": JSON.stringify(loose), "src/x.ts": "export {};\n" });
    await hook(id, secret, mrEvent("update", { oldrev: "y" }));
    expect(last()).toMatchObject({ state: "failed" });
    // Taking it back stops it counting.
    await hook(id, secret, mrEvent("approved", {}, { id: 20, username: "maint" }));
    expect(last()).toMatchObject({ state: "success" });
    await hook(id, secret, mrEvent("unapproved", {}, { id: 20, username: "maint" }));
    expect(last()).toMatchObject({ state: "failed" });
  });

  it("let a breaking change to a contract the rules list pass only with a Maintainer's approval, and an additive one pass", async () => {
    const { id, secret } = await connected();
    const op = (path: string) => ({ [path]: { get: { responses: { "200": { description: "ok" } } } } });
    const spec = (...paths: string[]) => JSON.stringify({ openapi: "3.0.3", info: { title: "t", version: "1" }, paths: Object.assign({}, ...paths.map(op)) });
    pushTo("main", { "voxium/architecture.json": JSON.stringify({ ...arch, contracts: [{ path: "api/openapi.json" }] }), "api/openapi.json": spec("/a", "/b") });
    w.mr.sha = pushTo("feature", { "api/openapi.json": spec("/a", "/b", "/c") });
    await hook(id, secret, mrEvent("open"));
    expect(last()).toMatchObject({ state: "success" });
    w.mr.sha = pushTo("feature", { "api/openapi.json": spec("/a") });
    await hook(id, secret, mrEvent("update", { oldrev: "x" }));
    expect(last()).toMatchObject({ state: "failed" });
    expect(last()!.description).toMatch(/breaking contract change/);
    expect([...w.notes.values()].at(-1)).toContain("Removes GET /b");
    await hook(id, secret, mrEvent("approved", {}, { id: 20, username: "maint" }));
    expect(last()).toMatchObject({ state: "success" });
  });

  it("never count an approval from a bot, such as a project access token with the Maintainer role, or from someone GitLab cannot confirm is a person", async () => {
    const { id, secret } = await connected();
    w.mr.sha = pushTo("feature", { "voxium/architecture.json": JSON.stringify({ ...arch, rules: [] }) });
    await hook(id, secret, mrEvent("open"));
    await hook(id, secret, mrEvent("approved", {}, { id: 30, username: "project_7_bot_30" }));
    expect(last()).toMatchObject({ state: "failed" });
    expect(w.calls).toContain("GET /users/30");
    // A Maintainer whose lookup fails does not count while it fails.
    w.usersDown = [20];
    await hook(id, secret, mrEvent("approved", {}, { id: 20, username: "maint" }));
    expect(last()).toMatchObject({ state: "failed" });
    w.usersDown = [];
    await hook(id, secret, mrEvent("update", { oldrev: "z" }));
    expect(last()).toMatchObject({ state: "success" });
  });

  it("let the newest check of a commit win, so the check of an approval that finishes late cannot pass what taking it back failed", async () => {
    const { id, secret } = await connected();
    w.mr.sha = pushTo("feature", { "voxium/architecture.json": JSON.stringify({ ...arch, rules: [] }) });
    await hook(id, secret, mrEvent("open"));
    // The approval's check is held at the Maintainer lookup...
    let release!: () => void;
    w.gates.set("GET /projects/7/members/all/20", new Promise<void>((r) => (release = r)));
    const req = new Request("https://vx.test/x", { method: "POST", headers: { "x-gitlab-token": secret }, body: JSON.stringify(mrEvent("approved", {}, { id: 20, username: "maint" })) });
    await (hookPost as unknown as (r: never, c: never) => Promise<Response>)(req as never, { params: Promise.resolve({ pid: String(id) }) } as never);
    const slow = pending.splice(0);
    while (!w.calls.includes("GET /projects/7/members/all/20")) await new Promise((r) => setTimeout(r, 1));
    // ...while the approval is taken back and that check finishes first.
    await hook(id, secret, mrEvent("unapproved", {}, { id: 20, username: "maint" }));
    expect(last()).toMatchObject({ state: "failed" });
    release();
    await Promise.all(slow);
    expect(last()).toMatchObject({ state: "failed" });
    expect(w.statuses.filter((x) => x.name === "voxium/rules" && x.state === "success")).toEqual([]);
  });

  it("check a merge request again when it is retargeted, and say so when the default branch is not set up instead of saying nothing", async () => {
    const { id, secret } = await connected();
    const bare = { "src/ui/page.ts": main["src/ui/page.ts"], "src/data/repo.ts": main["src/data/repo.ts"] };
    w.commits.d1 = bare;
    w.branches.dev = "d1";
    // Into a branch without rules: no check, as on GitHub.
    w.mr.target_branch = "dev";
    w.mr.sha = pushTo("feature", { "src/data/up.ts": `import "../ui/page";\n` });
    await hook(id, secret, mrEvent("open"));
    expect(w.statuses).toEqual([]);
    // Retargeted to the default branch without a new push: its rules apply now.
    w.mr.target_branch = "main";
    await hook(id, secret, { ...mrEvent("update"), changes: { target_branch: { previous: "dev", current: "main" } } });
    expect(last()).toMatchObject({ state: "failed" });
    // An update that changes neither the code nor the target is not checked again.
    const before = w.statuses.length;
    await hook(id, secret, { ...mrEvent("update"), changes: { title: { previous: "a", current: "b" } } });
    expect(w.statuses.length).toBe(before);
    // The default branch without its rules: a status says so, and never passes.
    w.branches.main = "d1";
    w.mr.sha = pushTo("feature", {});
    await hook(id, secret, mrEvent("update", { oldrev: "q" }));
    expect(last()).toMatchObject({ state: "failed", description: expect.stringMatching(/not set up on main/) });
  });

  it("follow the default branch when it is changed on GitLab after the project was connected", async () => {
    const { id, secret } = await connected();
    w.defaultBranch = "trunk";
    w.branches.trunk = pushTo("trunk", { "src/data/up.ts": `import "../ui/page";\n` });
    expect(await hook(id, secret, { object_kind: "push", project_id: 7, ref: "refs/heads/trunk" })).toBe(200);
    expect(raw.prepare("SELECT default_branch FROM gitlab_projects").all()).toEqual([{ default_branch: "trunk" }]);
    expect(raw.prepare("SELECT complete, new_count FROM gitlab_snapshots").all()).toEqual([{ complete: 1, new_count: 1 }]);
    // Merge requests into it are judged as into the default branch.
    w.mr.target_branch = "trunk";
    w.mr.sha = pushTo("feature", {});
    await hook(id, secret, mrEvent("open"));
    expect(w.statuses.filter((x) => x.state !== "running").map((x) => x.name)).toEqual(["voxium/rules"]);
  });

  it("still read a token sealed with the key it shared with Slack webhooks, and seal it again with its own", async () => {
    const { id, secret } = await connected();
    const raw32 = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("voxium-notify|session-secret"));
    const k = await crypto.subtle.importKey("raw", raw32, { name: "AES-GCM" }, false, ["encrypt"]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, new TextEncoder().encode(TOKEN)));
    const legacy = Buffer.concat([iv, ct]).toString("base64url");
    raw.prepare("UPDATE gitlab_projects SET token_enc = ?").run(legacy);
    w.mr.sha = pushTo("feature", {});
    await hook(id, secret, mrEvent("open"));
    expect(last()).toMatchObject({ state: "success" });
    const now = (raw.prepare("SELECT token_enc FROM gitlab_projects").all()[0] as { token_enc: string }).token_enc;
    expect(now).not.toBe(legacy);
    const { openText } = await import("./notify");
    expect(await openText("session-secret", now, "gitlab")).toBe(TOKEN);
    expect(await openText("session-secret", now, "slack")).toBeNull();
  });

  it("never passes code the archive shows differently from the commit", async () => {
    const { id, secret } = await connected();
    w.mr.sha = pushTo("feature", { "src/data/up.ts": `import "../ui/page";\n` });
    w.tampered = ["src/data/up.ts"];
    await hook(id, secret, mrEvent("open"));
    expect(last()).toMatchObject({ state: "failed" });
    expect(last()!.description).not.toMatch(/^No new violations/);
  });

  it("analyse the default branch after a push to it, and are disconnected with their webhook", async () => {
    const { id, secret } = await connected();
    w.branches.main = pushTo("main", { "src/data/up.ts": `import "../ui/page";\n` });
    expect(await hook(id, secret, { object_kind: "push", project_id: 7, ref: "refs/heads/main" })).toBe(200);
    expect(raw.prepare("SELECT complete, new_count FROM gitlab_snapshots").all()).toEqual([{ complete: 1, new_count: 1 }]);
    await hook(id, secret, { object_kind: "push", project_id: 7, ref: "refs/heads/other" });
    expect(raw.prepare("SELECT COUNT(*) AS n FROM gitlab_snapshots").all()).toEqual([{ n: 1 }]);
    await form(connectPost, { id: "1" }, { action: "disconnect", project_id: String(id) });
    expect(w.calls).toContain("DELETE /projects/7/hooks/55");
    expect(raw.prepare("SELECT COUNT(*) AS n FROM gitlab_projects").all()).toEqual([{ n: 0 }]);
    expect(await hook(id, secret, mrEvent("open"))).toBe(404);
  });

  it("raise an event for each check, and for new violations on the default branch, without a line of code", async () => {
    const { id, secret } = await connected();
    raw.prepare("INSERT INTO webhook_endpoints (org_id, name, url_enc, url_host, url_hint, secret_enc, events) VALUES (?, 'w', 'x', 'h', 'h', 'x', ?)").run(1, '["check.finished","violations.new"]');
    w.mr.sha = pushTo("feature", { "src/data/up.ts": `import "../ui/page";\n` });
    await hook(id, secret, mrEvent("open"));
    w.branches.main = pushTo("main", { "src/data/up.ts": `import "../ui/page";\n` });
    await hook(id, secret, { object_kind: "push", project_id: 7, ref: "refs/heads/main" });
    const sent = (raw.prepare("SELECT body FROM webhook_deliveries ORDER BY id").all() as Array<{ body: string }>).map((d) => JSON.parse(d.body));
    expect(sent.map((e) => e.type)).toEqual(["check.finished", "violations.new"]);
    expect(sent[0].data).toMatchObject({ repository: { id: `gl_${id}`, host: "gitlab", name: "group/app" }, check: { result: "failure", new_violations: 1, violations: [{ rule: "L1", file: "src/data/up.ts" }] } });
    expect(sent[1].data).toMatchObject({ repository: { id: `gl_${id}` } });
    expect(JSON.stringify(sent)).not.toContain("../ui/page");
  });
});
