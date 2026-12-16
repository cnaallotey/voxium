import { gzipSync } from "node:zlib";
import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildSetupFiles, type Architecture } from "@voxium/core";
import { database, type Sqlite } from "./test-db";
import type { D1Database } from "./d1";

let db: D1Database;
let raw: Sqlite;
let pending: Promise<unknown>[] = [];

vi.mock("./env", () => ({
  getEnv: () => ({ DB: db, APP_URL: "https://vx.test", SESSION_SECRET: "session-secret", GITHUB_APP_ID: "1", GITHUB_APP_PRIVATE_KEY: "k" }),
  waitUntil: (p: Promise<unknown>) => void pending.push(p),
}));
// Who may connect repositories is GitHub's to say, and tested with the other organization routes.
vi.mock("./open-org", () => ({
  openManagedOrg: async () => ({ org: { id: 1, account_login: "o" }, user: { id: 1, login: "lead" }, role: "team_leader" }),
}));

const notices: string[] = [];
vi.mock("./notify", async (original) => ({
  ...(await original<typeof import("./notify")>()),
  notifyOrg: async (_env: unknown, _org: number, kind: string, text: string) => void notices.push(`${kind}: ${text}`),
}));

const { POST: connectPost } = await import("../app/api/orgs/[id]/bitbucket/route");
const { runBitbucketPrCheck } = await import("./bitbucket-job");
const { getBitbucketRepo } = await import("./bitbucket-store");
const { POST: hookPost } = await import("../app/api/bitbucket/hook/[rid]/route");

const API = "https://api.bitbucket.org/2.0";
const TOKEN = "ATCTT3xFfGN0-test-token-abcdefghijklmnop";
const UUID = "{repo-1}";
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
  /** The first parent of each commit, and any others. */
  parents: Record<string, string[]>;
  pr: { id: number; head: string; target: string; state: string; author: string; fork: boolean; description?: string; branch?: string; authorType?: string; message?: string };
  /** The commits that are only in the fork, what the token may do there, and how many of the PR's commits Bitbucket lists. */
  fork: { only: string[]; read: boolean; status: boolean; gone: boolean; listed: number };
  diff: string;
  diffTo: string;
  hookDenied: boolean;
  admins: string[];
  apps: string[];
  statuses: Array<{ sha: string; key: string; name: string; state: string; description: string; url: string }>;
  comments: Map<number, string>;
  hooks: Array<{ url: string; secret: string; events: string[] }>;
  tampered: string[];
  calls: string[];
  next: number;
}
let w: World;

const sha = (n: number) => crypto.createHash("sha1").update(String(n)).digest("hex");
function tarEntry(name: string, body: string): Buffer {
  const data = Buffer.from(body);
  const h = Buffer.alloc(512);
  h.write(`ws-app-abc/${name}`, 0);
  h.write(`${data.length.toString(8).padStart(11, "0")}\0`, 124);
  h.write("0", 156);
  h.write("ustar", 257);
  h.fill(" ", 148, 156);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
  return Buffer.concat([h, data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
}
function ancestors(sha: string): string[] {
  const out: string[] = [];
  for (const q = [sha]; q.length; ) {
    const s = q.shift()!;
    if (out.includes(s)) continue;
    out.push(s);
    q.push(...(w.parents[s] ?? []));
  }
  return out;
}
const full = (rev: string) => Object.keys(w.commits).find((s) => s.startsWith(rev));

function bitbucket() {
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(String(init.body)) : null;
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { "content-type": "application/json" } });
    if ((init.headers as Record<string, string>)?.authorization !== `Bearer ${TOKEN}`) return json({}, 401);
    const u = new URL(url);
    let m: RegExpMatchArray | null;
    if ((m = u.pathname.match(/^\/(?:ws\/app|other\/app)\/get\/(\w+)\.tar\.gz$/)) && u.origin === "https://bitbucket.org") {
      if (w.fork.only.includes(m[1]) !== u.pathname.startsWith("/other/")) return json({}, 404);
      const files = w.commits[m[1]];
      return new Response(gzipSync(Buffer.concat([...Object.entries(files).map(([f, c]) => tarEntry(f, w.tampered.includes(f) ? `${c}// changed` : c)), Buffer.alloc(1024)])));
    }
    if (!url.startsWith(`${API}/`)) return json({ error: `unexpected ${url}` }, 500);
    const p = decodeURIComponent(u.pathname.slice("/2.0".length));
    w.calls.push(`${method} ${p}`);
    if ((m = p.match(/^\/users\/(.+)$/))) return json({ uuid: m[1], type: w.apps.includes(m[1]) ? "app_user" : "user" });
    const repo = p.match(/^\/repositories\/(?:ws\/(?:app|\{repo-1\})|other\/\{fork\})(\/.*)?$/);
    if (!repo) return json({}, 404);
    const inFork = p.startsWith("/repositories/other/");
    if (inFork && !w.fork.read) return json({}, 403);
    const r = repo[1] ?? "";
    // A fork's own commits are in the fork and nowhere else.
    const named = r.match(/^\/(?:commit|src)\/(\w+)/)?.[1] ?? "";
    if (!inFork && w.fork.only.some((s) => named && s.startsWith(named))) return json({}, 404);
    if (inFork && r.endsWith("/statuses/build") && !w.fork.status) return json({}, 403);
    if (r === "") return inFork ? json({ uuid: "{fork}", full_name: "other/app", is_private: true }) : json({ uuid: UUID, full_name: "ws/app", is_private: true, mainbranch: { name: "main" } });
    if ((m = r.match(/^\/refs\/branches\/(.+)$/))) return w.branches[m[1]] ? json({ target: { hash: w.branches[m[1]] } }) : json({}, 404);
    if ((m = r.match(/^\/commit\/(\w+)$/)) && method === "GET") return full(m[1]) ? json({ hash: full(m[1]) }) : json({}, 404);
    if ((m = r.match(/^\/merge-base\/(\w+)\.\.(\w+)$/))) {
      if (w.fork.only.includes(m[1]) || w.fork.only.includes(m[2])) return json({}, 404);
      const theirs = ancestors(m[2]);
      return json({ hash: ancestors(m[1]).find((s) => theirs.includes(s)) });
    }
    if (r === `/pullrequests/${w.pr.id}/commits`) {
      const base = ancestors(w.branches[w.pr.target]);
      const own = ancestors(w.pr.head).filter((s) => !base.includes(s));
      return json({ values: own.slice(0, w.fork.listed).map((hash) => ({ hash, message: w.pr.message ?? "A change", author: { raw: "Ann <ann@x.test>" }, parents: w.parents[hash].map((h) => ({ hash: h })) })) });
    }
    if (r === `/pullrequests/${w.pr.id}/diff`) return new Response(null, { status: 302, headers: { location: w.diffTo } });
    if (r === "/diff/a..b") return new Response(w.diff);
    if ((m = r.match(/^\/src\/(\w+)\/$/))) {
      const files = Object.entries(w.commits[m[1]]).map(([path, c]) => ({ type: "commit_file", path, size: Buffer.byteLength(c) }));
      return json({ values: [{ type: "commit_directory", path: "src" }, ...files], pagelen: 100 });
    }
    if ((m = r.match(/^\/src\/(\w+)\/(.+)$/))) {
      const text = w.commits[m[1]]?.[m[2]];
      return text === undefined ? json({}, 404) : new Response(text);
    }
    if (r === `/pullrequests/${w.pr.id}`) {
      return json({
        id: w.pr.id,
        title: "A change",
        description: w.pr.description,
        state: w.pr.state,
        author: { uuid: w.pr.author, type: w.pr.authorType ?? "user" },
        source: {
          branch: { name: w.pr.branch ?? "feature" },
          commit: { hash: w.pr.head.slice(0, 12) },
          repository: w.fork.gone ? null : w.pr.fork ? { uuid: "{fork}", full_name: "other/app" } : { uuid: UUID, full_name: "ws/app" },
        },
        destination: { branch: { name: w.pr.target } },
      });
    }
    if ((m = r.match(/^\/commit\/(\w+)\/statuses\/build$/)) && method === "POST") {
      w.statuses.push({ sha: m[1], ...body });
      return json({}, 201);
    }
    if (r === `/pullrequests/${w.pr.id}/comments` && method === "POST") {
      w.comments.set(++w.next, body.content.raw);
      return json({ id: w.next }, 201);
    }
    if ((m = r.match(/^\/pullrequests\/\d+\/comments\/(\d+)$/)) && method === "PUT") {
      if (!w.comments.has(+m[1])) return json({}, 404);
      w.comments.set(+m[1], body.content.raw);
      return json({});
    }
    if ((m = r.match(/^\/permissions-config\/users\/(.+)$/))) return w.admins.includes(m[1]) ? json({ permission: "admin" }) : json({ permission: "write" });
    if (r === "/hooks" && method === "POST") {
      w.hooks.push({ url: body.url, secret: body.secret, events: body.events });
      return json({ uuid: "{hook-1}" }, 201);
    }
    if (r === "/hooks/{hook-1}" && method === "PUT") {
      if (w.hookDenied) return json({}, 403);
      // As Bitbucket documents it: a secret that is not sent stays.
      w.hooks[0] = { url: body.url, secret: "secret" in body ? body.secret : w.hooks[0].secret, events: body.events };
      return json({ uuid: "{hook-1}" });
    }
    if (r === "/hooks/{hook-1}" && method === "DELETE") return new Response(null, { status: 204 });
    return json({ error: `unexpected ${method} ${r}` }, 500);
  });
}

const settle = async () => {
  while (pending.length) await Promise.all(pending.splice(0));
};
async function connect(): Promise<{ id: number; secret: string }> {
  const req = new Request("https://vx.test/api", {
    method: "POST",
    headers: { origin: "https://vx.test", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ action: "connect", workspace: "ws", repository: "app", token: TOKEN }).toString(),
  });
  const res = await (connectPost as unknown as (r: never, c: never) => Promise<Response>)(req as never, { params: Promise.resolve({ id: "1" }) } as never);
  const to = new URL(res.headers.get("location")!);
  expect(to.searchParams.get("error")).toBeNull();
  return { id: Number(to.pathname.split("/").pop()), secret: w.hooks.at(-1)!.secret };
}
async function deliver(id: number, secret: string | null, key: string, payload: object): Promise<number> {
  const text = JSON.stringify(payload);
  const headers: Record<string, string> = { "content-type": "application/json", "x-event-key": key };
  if (secret !== null) headers["x-hub-signature"] = `sha256=${crypto.createHmac("sha256", secret).update(text).digest("hex")}`;
  const req = new Request("https://vx.test/x", { method: "POST", headers, body: text });
  const res = await (hookPost as unknown as (r: never, c: never) => Promise<Response>)(req as never, { params: Promise.resolve({ rid: String(id) }) } as never);
  await settle();
  return res.status;
}
const prEvent = (over: object = {}) => ({
  repository: { uuid: UUID },
  pullrequest: { id: w.pr.id, source: { commit: { hash: w.pr.head.slice(0, 12) }, repository: { uuid: UUID } }, destination: { branch: { name: w.pr.target } } },
  ...over,
});
const approval = (uuid: string) => ({ ...prEvent(), approval: { user: { uuid, nickname: `n${uuid}`, type: "user" } } });
function commit(files: Record<string, string>, ...parents: string[]): string {
  const s = sha(++w.next);
  w.commits[s] = { ...w.commits[parents[0]], ...files };
  w.parents[s] = parents;
  return s;
}
const push = (files: Record<string, string>): string => (w.pr.head = commit(files, w.branches.main));
/** A pull request from a fork, with one commit on top of the main branch or of `parents`. */
function forkPush(files: Record<string, string>, ...parents: string[]): string {
  w.pr.fork = true;
  w.fork.read = true;
  const s = commit(files, ...(parents.length ? parents : [w.branches.main]));
  w.fork.only.push(s);
  return (w.pr.head = s);
}
const pushMain = (files: Record<string, string>) => (w.branches.main = commit(files, w.branches.main));
const pushEvent = (...names: Array<string | null>) => ({ repository: { uuid: UUID }, push: { changes: names.map((name) => ({ new: name === null ? null : { type: "branch", name, target: { hash: w.branches.main } } })) } });
async function act(id: number, action: string): Promise<string | null> {
  const req = new Request("https://vx.test/api", {
    method: "POST",
    headers: { origin: "https://vx.test", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ action, repo_id: String(id) }).toString(),
  });
  const res = await (connectPost as unknown as (r: never, c: never) => Promise<Response>)(req as never, { params: Promise.resolve({ id: "1" }) } as never);
  return new URL(res.headers.get("location")!).searchParams.get("error");
}
const last = () => w.statuses.filter((s) => s.sha === w.pr.head && s.state !== "INPROGRESS").at(-1);

beforeEach(() => {
  notices.length = 0;
  ({ db, raw } = database());
  raw.exec("INSERT INTO orgs (id, installation_id, account_login, account_type) VALUES (1, 3, 'o', 'Organization')");
  raw.exec("INSERT INTO users (id, github_id, login) VALUES (1, 100, 'lead')");
  pending = [];
  const m1 = sha(0);
  w = { parents: { [m1]: [] }, fork: { only: [], read: false, status: true, gone: false, listed: 99 }, diff: "", diffTo: `${API}/repositories/ws/app/diff/a..b?topic=true`, hookDenied: false, commits: { [m1]: main }, branches: { main: m1 }, pr: { id: 7, head: m1, target: "main", state: "OPEN", author: "{author}", fork: false }, admins: ["{admin}", "{author}", "{app}"], apps: ["{app}"], statuses: [], comments: new Map(), hooks: [], tampered: [], calls: [], next: 100 };
  bitbucket();
});

afterEach(() => vi.restoreAllMocks());

describe("bitbucket pull requests", () => {
  it("connects a repository with a signed webhook for pushes and pull requests, and keeps no secret in the clear", async () => {
    const { id, secret } = await connect();
    expect(w.hooks).toEqual([{ url: `https://vx.test/api/bitbucket/hook/${id}`, secret, events: ["repo:push", "pullrequest:created", "pullrequest:updated", "pullrequest:approved", "pullrequest:unapproved"] }]);
    const row = raw.prepare("SELECT * FROM bitbucket_repos").all()[0] as Record<string, unknown>;
    expect(row).toMatchObject({ repo_uuid: UUID, full_name: "ws/app", default_branch: "main", is_private: 1, hook_uuid: "{hook-1}" });
    expect(JSON.stringify(row)).not.toContain(TOKEN);
    expect(JSON.stringify(row)).not.toContain(secret);
  });

  it("answers an unsigned or wrongly signed delivery as if nothing were there, and does no work", async () => {
    const { id } = await connect();
    expect(await deliver(id, null, "pullrequest:created", prEvent())).toBe(404);
    expect(await deliver(id, "guess", "pullrequest:created", prEvent())).toBe(404);
    expect(await deliver(id + 1, "guess", "pullrequest:created", prEvent())).toBe(404);
    expect(w.statuses).toEqual([]);
  });

  it("passes a clean pull request with a build status and no comment", async () => {
    const { id, secret } = await connect();
    push({ "src/ui/more.ts": `import "../data/repo";\n` });
    expect(await deliver(id, secret, "pullrequest:created", prEvent())).toBe(200);
    expect(last()).toMatchObject({ key: "voxium-rules", name: "voxium/rules", state: "SUCCESSFUL", url: `https://vx.test/bitbucket/${id}` });
    expect(w.comments.size).toBe(0);
    expect(raw.prepare("SELECT pr_id, head_sha, state FROM bitbucket_checks").all()).toEqual([{ pr_id: 7, head_sha: w.pr.head, state: "success" }]);
  });

  it("fails a violation with one comment, edits that comment on the next push, and skips an edit of the title", async () => {
    const { id, secret } = await connect();
    push({ "src/data/bad.ts": `import "../ui/page";\n` });
    await deliver(id, secret, "pullrequest:created", prEvent());
    expect(last()?.state).toBe("FAILED");
    expect(w.comments.size).toBe(1);
    const [commentId, first] = [...w.comments][0];
    expect(first).toContain("src/data/bad.ts");
    expect(first).toContain("https://bitbucket.org/ws/app/src/");

    push({ "src/data/bad.ts": `export const fixed = 1;\n` });
    await deliver(id, secret, "pullrequest:updated", prEvent());
    expect(last()?.state).toBe("SUCCESSFUL");
    expect([...w.comments.keys()]).toEqual([commentId]);
    expect(w.comments.get(commentId)).toContain("no new violations");

    const checks = raw.prepare("SELECT COUNT(*) AS n FROM bitbucket_checks").all()[0];
    await deliver(id, secret, "pullrequest:updated", prEvent());
    expect(raw.prepare("SELECT COUNT(*) AS n FROM bitbucket_checks").all()[0]).toEqual(checks);
  });

  it("raises an event for each check", async () => {
    const { id, secret } = await connect();
    raw.prepare("INSERT INTO webhook_endpoints (org_id, name, url_enc, url_host, url_hint, secret_enc, events) VALUES (?, 'w', 'x', 'h', 'h', 'x', ?)").run(1, '["check.finished"]');
    push({ "src/data/bad.ts": `import "../ui/page";\n` });
    await deliver(id, secret, "pullrequest:created", prEvent());
    const sent = (raw.prepare("SELECT body FROM webhook_deliveries").all() as Array<{ body: string }>).map((d) => JSON.parse(d.body));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: "check.finished", data: { repository: { id: `bb_${id}`, host: "bitbucket" }, check: { result: "failure", new_violations: 1 } } });
    expect(sent[0].data.check.violations[0]).toMatchObject({ rule: "L1", file: "src/data/bad.ts" });
  });

  it("posts the comment again when someone deleted it", async () => {
    const { id, secret } = await connect();
    push({ "src/data/bad.ts": `import "../ui/page";\n` });
    await deliver(id, secret, "pullrequest:created", prEvent());
    w.comments.clear();
    push({ "src/data/bad.ts": `import "../ui/page";\n// again\n` });
    await deliver(id, secret, "pullrequest:updated", prEvent());
    expect(w.comments.size).toBe(1);
  });

  it("does not trust an archive that differs from the commit", async () => {
    const { id, secret } = await connect();
    push({ "src/data/bad.ts": `import "../ui/page";\n` });
    w.tampered = ["src/data/bad.ts"];
    await deliver(id, secret, "pullrequest:created", prEvent());
    expect(last()?.state).toBe("FAILED");
    expect(last()?.description).not.toMatch(/^No new/);
  });

  it("needs a repository admin other than the author, and a person, to approve a change to the rules, for that commit", async () => {
    const { id, secret } = await connect();
    push({ "voxium/architecture.json": JSON.stringify({ ...arch, rules: [] }) });
    await deliver(id, secret, "pullrequest:created", prEvent());
    expect(last()?.state).toBe("FAILED");
    expect([...w.comments.values()][0]).toContain("Admin permission on the repository");

    // The author, an app and someone with write access do not count.
    await deliver(id, secret, "pullrequest:approved", approval("{author}"));
    await deliver(id, secret, "pullrequest:approved", { ...prEvent(), approval: { user: { uuid: "{app}", type: "app_user" } } });
    await deliver(id, secret, "pullrequest:approved", approval("{writer}"));
    expect(last()?.state).toBe("FAILED");

    await deliver(id, secret, "pullrequest:approved", approval("{admin}"));
    expect(last()?.state).toBe("SUCCESSFUL");

    // Withdrawn, it stops counting; and a new push needs a new approval.
    await deliver(id, secret, "pullrequest:unapproved", approval("{admin}"));
    expect(last()?.state).toBe("FAILED");
    await deliver(id, secret, "pullrequest:approved", approval("{admin}"));
    push({ ...w.commits[w.pr.head], "src/ui/x.ts": `export const x = 1;\n` });
    await deliver(id, secret, "pullrequest:updated", prEvent());
    expect(last()?.state).toBe("FAILED");
  });

  it("says plainly when the main branch has no rules", async () => {
    const { id, secret } = await connect();
    w.commits[w.branches.main] = { "src/a.ts": "" };
    push({});
    await deliver(id, secret, "pullrequest:created", prEvent());
    expect(last()).toMatchObject({ state: "FAILED" });
    expect(last()?.description).toContain("not set up");
  });

  it("ignores an event about another repository signed with this one's secret", async () => {
    const { id, secret } = await connect();
    expect(await deliver(id, secret, "pullrequest:created", prEvent({ repository: { uuid: "{other}" } }))).toBe(200);
    expect(w.statuses).toEqual([]);
  });

  it("disconnects, deleting the webhook and everything kept", async () => {
    const { id } = await connect();
    const req = new Request("https://vx.test/api", {
      method: "POST",
      headers: { origin: "https://vx.test", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ action: "disconnect", repo_id: String(id) }).toString(),
    });
    await (connectPost as unknown as (r: never, c: never) => Promise<Response>)(req as never, { params: Promise.resolve({ id: "1" }) } as never);
    expect(w.calls).toContain("DELETE /repositories/ws/{repo-1}/hooks/{hook-1}");
    expect(raw.prepare("SELECT COUNT(*) AS n FROM bitbucket_repos").all()[0]).toEqual({ n: 0 });
  });
});

describe("bitbucket pull requests from forks", () => {
  const loose = () => ({ "voxium/architecture.json": JSON.stringify({ ...arch, rules: [] }) });

  it("are not checked when the token cannot read the fork, which a comment says, never a status", async () => {
    const { id, secret } = await connect();
    forkPush({});
    w.fork.read = false;
    await deliver(id, secret, "pullrequest:created", prEvent());
    expect(w.statuses).toEqual([]);
    expect([...w.comments.values()]).toEqual([expect.stringContaining("cannot read the fork")]);
    w.fork.gone = true;
    await deliver(id, secret, "pullrequest:created", prEvent());
    expect(w.statuses).toEqual([]);
    expect([...w.comments.values()]).toEqual([expect.stringContaining("no longer exists")]);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM bitbucket_checks").all()).toEqual([{ n: 0 }]);
  });

  it("are checked by the rules of the connected repository, with the status on the fork's commit", async () => {
    const { id, secret } = await connect();
    forkPush({ "src/data/bad.ts": `import "../ui/page";\n` });
    await deliver(id, secret, "pullrequest:created", prEvent());
    expect(last()).toMatchObject({ state: "FAILED", name: "voxium/rules" });
    expect(w.calls).toContain(`POST /repositories/other/{fork}/commit/${w.pr.head}/statuses/build`);
    expect([...w.comments.values()][0]).toContain("https://bitbucket.org/other/app/src/");
    forkPush({});
    await deliver(id, secret, "pullrequest:updated", prEvent());
    expect(last()).toMatchObject({ state: "SUCCESSFUL" });
  });

  it("say the result in the comment, also a pass, when the status is refused", async () => {
    const { id, secret } = await connect();
    w.fork.status = false;
    forkPush({});
    await deliver(id, secret, "pullrequest:created", prEvent());
    expect(w.statuses).toEqual([]);
    expect([...w.comments.values()]).toEqual([expect.stringMatching(/no new violations[\s\S]*this comment is the only result/)]);
  });

  it("need the approval of an admin of the connected repository for a change to the rules", async () => {
    const { id, secret } = await connect();
    forkPush(loose());
    await deliver(id, secret, "pullrequest:created", prEvent());
    expect(last()?.state).toBe("FAILED");
    await deliver(id, secret, "pullrequest:approved", approval("{author}"));
    expect(last()?.state).toBe("FAILED");
    await deliver(id, secret, "pullrequest:approved", approval("{admin}"));
    expect(last()?.state).toBe("SUCCESSFUL");
  });

  it("branch off at the newest commit of the base branch they were brought up to date with", async () => {
    const { id, secret } = await connect();
    const reworded = (rationale: string) => ({ "voxium/architecture.json": JSON.stringify({ ...arch, rules: arch.rules.map((r) => ({ ...r, rationale })) }) });
    const old = w.branches.main;
    const first = forkPush({ "src/ui/a.ts": "export const a = 1;\n" }, old);
    // The rules change on the main branch, the fork merges that in, and then they change there again.
    const merged = pushMain(reworded("Second."));
    pushMain(reworded("Third."));
    forkPush(reworded("Second."), first, merged);
    await deliver(id, secret, "pullrequest:created", prEvent());
    expect(last()).toMatchObject({ state: "SUCCESSFUL" });
    // The same rules on a branch that merged nothing in are a change of the pull request's own.
    forkPush(reworded("Second."), old);
    await deliver(id, secret, "pullrequest:updated", prEvent());
    expect(last()).toMatchObject({ state: "FAILED", description: expect.stringContaining("approv") });
  });

  it("fail when Bitbucket lists too few of their commits, so that an earlier change to the rules cannot hide", async () => {
    const { id, secret } = await connect();
    const first = forkPush(loose());
    forkPush({ "src/ui/b.ts": "export const b = 1;\n" }, first);
    w.fork.listed = 1;
    vi.spyOn(console, "error").mockImplementation(() => {});
    await deliver(id, secret, "pullrequest:created", prEvent());
    expect(last()).toMatchObject({ state: "FAILED", description: expect.stringContaining("could not complete") });
    w.fork.listed = 99;
    await deliver(id, secret, "pullrequest:updated", prEvent());
    expect(last()).toMatchObject({ state: "FAILED", description: expect.stringContaining("approv") });
  });
});

describe("a bitbucket main branch", () => {
  const snapshots = () => raw.prepare("SELECT commit_sha, complete, new_count FROM bitbucket_snapshots ORDER BY id").all();
  const later = () => raw.exec("UPDATE bitbucket_repos SET last_snapshot_at = datetime('now', '-5 minutes')");

  it("is analysed after a push to it, once a commit and at most once a minute", async () => {
    const { id, secret } = await connect();
    raw.prepare("INSERT INTO webhook_endpoints (org_id, name, url_enc, url_host, url_hint, secret_enc, events) VALUES (1, 'w', 'x', 'h', 'h', 'x', ?)").run('["violations.new"]');
    pushMain({ "src/data/up.ts": `import "../ui/page";\n` });
    expect(await deliver(id, null, "repo:push", pushEvent("main"))).toBe(404);
    await deliver(id, secret, "repo:push", pushEvent("other", null));
    await deliver(id, secret, "repo:push", { ...pushEvent("main"), repository: { uuid: "{other}" } });
    expect(snapshots()).toEqual([]);
    await deliver(id, secret, "repo:push", pushEvent("other", "main"));
    const first = { commit_sha: w.branches.main, complete: 1, new_count: 1 };
    expect(snapshots()).toEqual([first]);
    // Said once, as a check did not stop it.
    expect(notices.splice(0)).toEqual([expect.stringMatching(/^violation: 1 new violation on ws\/app main[\s\S]*\/bitbucket\/\d+\/drift/)]);
    pushMain({ "src/data/up.ts": "" });
    await deliver(id, secret, "repo:push", pushEvent("main"));
    expect(snapshots()).toEqual([first]);
    later();
    await deliver(id, secret, "repo:push", pushEvent("main"));
    later();
    await deliver(id, secret, "repo:push", pushEvent("main"));
    expect(snapshots()).toEqual([first, { commit_sha: w.branches.main, complete: 1, new_count: 0 }]);
    expect(notices).toEqual([]);
    const events = (raw.prepare("SELECT body FROM webhook_deliveries").all() as Array<{ body: string }>).map((d) => JSON.parse(d.body));
    expect(events).toMatchObject([{ type: "violations.new", data: { repository: { id: `bb_${id}`, host: "bitbucket" }, new_violations: 1, previous_new_violations: 0, rules: [{ rule: "L1", new_violations: 1 }] } }]);
    const { newestHostSnapshots } = await import("./host-snapshots");
    expect(JSON.parse((await newestHostSnapshots(db, "bitbucket", id)).complete!.snapshot_json).modules.map((m: { name: string }) => m.name).sort()).toEqual(["data", "ui"]);
  });

  it("is never called clean when some of its code could not be read", async () => {
    const { id, secret } = await connect();
    pushMain({ "src/data/up.ts": `import "../ui/page";\n` });
    w.tampered = ["src/data/up.ts"];
    await deliver(id, secret, "repo:push", pushEvent("main"));
    expect(snapshots()).toMatchObject([{ complete: 0 }]);
    expect(notices).toEqual([]);
  });

  it("is analysed when a manager asks, and says when it is not set up", async () => {
    const { id } = await connect();
    expect(await act(id, "analyse")).toBeNull();
    expect(snapshots()).toHaveLength(1);
    expect(await act(id, "analyse")).toMatch(/less than a minute/);
    later();
    w.branches.main = commit({}, w.branches.main);
    delete w.commits[w.branches.main]["voxium/architecture.json"];
    expect(await act(id, "analyse")).toMatch(/not set up/);
  });

  it("has its pushes added to a webhook made before, which keeps its secret", async () => {
    const { id, secret } = await connect();
    raw.exec("UPDATE bitbucket_repos SET push_hook = 0");
    w.hooks[0].events = w.hooks[0].events.filter((e) => e !== "repo:push");
    push({});
    w.hookDenied = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    await deliver(id, secret, "pullrequest:created", prEvent());
    expect(last()?.state).toBe("SUCCESSFUL");
    expect(raw.prepare("SELECT push_hook FROM bitbucket_repos").all()).toEqual([{ push_hook: 0 }]);
    w.hookDenied = false;
    push({ "src/ui/z.ts": "" });
    await deliver(id, secret, "pullrequest:updated", prEvent());
    expect(w.hooks[0]).toMatchObject({ secret, url: `https://vx.test/api/bitbucket/hook/${id}`, events: expect.arrayContaining(["repo:push", "pullrequest:approved"]) });
    expect(raw.prepare("SELECT push_hook FROM bitbucket_repos").all()).toEqual([{ push_hook: 1 }]);
  });
});

describe("the advisory review and the coding agent of a bitbucket pull request", () => {
  const advisory = { id: "ADV1", type: "advisory" as const, severity: "warn" as const, text: "Keep components small.", description: "Small.", rationale: "Reads well." };
  const env = async () => (await import("./env")).getEnv();
  const answer = () => {
    const sent: string[] = [];
    const call = async ({ user }: { user: string }) => {
      sent.push(user);
      return { text: JSON.stringify({ findings: [{ rule: "ADV1", file: "src/ui/big.ts", line: 1, concern: "Too big." }] }), refused: false };
    };
    return { sent, call };
  };
  async function ready() {
    const { id } = await connect();
    pushMain({ "voxium/architecture.json": JSON.stringify({ ...arch, rules: [...arch.rules, advisory] }) });
    push({ "src/ui/big.ts": "export const big = 1;\n" });
    w.diff = `diff --git a/src/ui/big.ts b/src/ui/big.ts\nnew file mode 100644\n--- /dev/null\n+++ b/src/ui/big.ts\n@@ -0,0 +1 @@\n+export const big = 1;\n`;
    const check = async (call: never) => runBitbucketPrCheck(await env(), (await getBitbucketRepo(db, id))!, { prId: 7 }, call);
    return { id, check };
  }

  it("reviews only when it is turned on, once a commit, in a comment of its own and without a build status", async () => {
    const { id, check } = await ready();
    const { sent, call } = answer();
    await check(call as never);
    expect(sent).toEqual([]);
    expect(await act(id, "advisory_on")).toBeNull();
    await check(call as never);
    await check(call as never);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("export const big = 1;");
    expect([...w.comments.values()]).toEqual([expect.stringMatching(/advisory review \(not blocking\)[\s\S]*Too big/)]);
    // Bitbucket counts passed builds, so an advisory one could stand in for a build that is asked for.
    expect(new Set(w.statuses.map((s) => s.name))).toEqual(new Set(["voxium/rules"]));
    const { reviewAllowance } = await import("./billing");
    raw.exec("INSERT INTO org_billing (org_id, customer_id, plan) VALUES (1, 'voxium-org-1', 'team')");
    expect((await reviewAllowance({ DB: db, CHARGEBEE_SITE: "x", CHARGEBEE_API_KEY: "y" } as never, 1)).used).toBe(1);
  });

  it("follows the diff nowhere but Bitbucket's API, and says when it could not review", async () => {
    const { id, check } = await ready();
    await act(id, "advisory_on");
    w.diffTo = "https://evil.example/2.0/diff";
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { sent, call } = answer();
    expect((await check(call as never))?.state).toBe("success");
    expect(sent).toEqual([]);
    expect([...w.comments.values()]).toEqual([expect.stringContaining("could not be completed")]);
  });

  it("keeps which agent opened it, from its commits, branch, description or bot account", async () => {
    const { id, secret } = await connect();
    const agent = async (pr: Partial<World["pr"]>) => {
      Object.assign(w.pr, { message: undefined, branch: undefined, description: undefined, authorType: undefined }, pr);
      push({ "src/ui/n.ts": `export const n = ${w.next};\n` });
      await deliver(id, secret, "pullrequest:updated", prEvent());
      return raw.prepare("SELECT agent, agent_signal FROM bitbucket_checks ORDER BY id DESC LIMIT 1").all()[0];
    };
    expect(await agent({ message: "Fix\n\nCo-Authored-By: Claude <noreply@anthropic.com>", branch: "codex/x" })).toEqual({ agent: "claude", agent_signal: "commit" });
    expect(await agent({ branch: "codex/x" })).toEqual({ agent: "codex", agent_signal: "branch" });
    expect(await agent({ description: "Generated with Claude Code" })).toEqual({ agent: "claude", agent_signal: "body" });
    expect(await agent({ authorType: "app_user" })).toEqual({ agent: "bot", agent_signal: "bot" });
    expect(await agent({})).toEqual({ agent: "human", agent_signal: "none" });
  });
});
