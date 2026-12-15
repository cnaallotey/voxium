import { gzipSync } from "node:zlib";
import crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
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

const { POST: connectPost } = await import("../app/api/orgs/[id]/bitbucket/route");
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
  pr: { id: number; head: string; target: string; state: string; author: string; fork: boolean };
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
    if ((m = u.pathname.match(/^\/ws\/app\/get\/(\w+)\.tar\.gz$/)) && u.origin === "https://bitbucket.org") {
      const files = w.commits[m[1]];
      return new Response(gzipSync(Buffer.concat([...Object.entries(files).map(([f, c]) => tarEntry(f, w.tampered.includes(f) ? `${c}// changed` : c)), Buffer.alloc(1024)])));
    }
    if (!url.startsWith(`${API}/`)) return json({ error: `unexpected ${url}` }, 500);
    const p = decodeURIComponent(u.pathname.slice("/2.0".length));
    w.calls.push(`${method} ${p}`);
    if ((m = p.match(/^\/users\/(.+)$/))) return json({ uuid: m[1], type: w.apps.includes(m[1]) ? "app_user" : "user" });
    const repo = p.match(/^\/repositories\/ws\/(app|\{repo-1\})(\/.*)?$/);
    if (!repo) return json({}, 404);
    const r = repo[2] ?? "";
    if (r === "") return json({ uuid: UUID, full_name: "ws/app", is_private: true, mainbranch: { name: "main" } });
    if ((m = r.match(/^\/refs\/branches\/(.+)$/))) return w.branches[m[1]] ? json({ target: { hash: w.branches[m[1]] } }) : json({}, 404);
    if ((m = r.match(/^\/commit\/(\w+)$/)) && method === "GET") return full(m[1]) ? json({ hash: full(m[1]) }) : json({}, 404);
    if ((m = r.match(/^\/merge-base\/(\w+)\.\.(\w+)$/))) return json({ hash: m[1] });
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
        state: w.pr.state,
        author: { uuid: w.pr.author, type: "user" },
        source: { branch: { name: "feature" }, commit: { hash: w.pr.head.slice(0, 12) }, repository: { uuid: w.pr.fork ? "{fork}" : UUID } },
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
function push(files: Record<string, string>): string {
  const s = sha(++w.next);
  w.commits[s] = { ...w.commits[w.branches.main], ...files };
  w.pr.head = s;
  return s;
}
const last = () => w.statuses.filter((s) => s.sha === w.pr.head && s.state !== "INPROGRESS").at(-1);

beforeEach(() => {
  ({ db, raw } = database());
  raw.exec("INSERT INTO orgs (id, installation_id, account_login, account_type) VALUES (1, 3, 'o', 'Organization')");
  raw.exec("INSERT INTO users (id, github_id, login) VALUES (1, 100, 'lead')");
  pending = [];
  const m1 = sha(0);
  w = { commits: { [m1]: main }, branches: { main: m1 }, pr: { id: 7, head: m1, target: "main", state: "OPEN", author: "{author}", fork: false }, admins: ["{admin}", "{author}", "{app}"], apps: ["{app}"], statuses: [], comments: new Map(), hooks: [], tampered: [], calls: [], next: 100 };
  bitbucket();
});

describe("bitbucket pull requests", () => {
  it("connects a repository with a signed webhook for pull requests, and keeps no secret in the clear", async () => {
    const { id, secret } = await connect();
    expect(w.hooks).toEqual([{ url: `https://vx.test/api/bitbucket/hook/${id}`, secret, events: ["pullrequest:created", "pullrequest:updated", "pullrequest:approved", "pullrequest:unapproved"] }]);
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

  it("says plainly when the main branch has no rules, and that a fork is not checked", async () => {
    const { id, secret } = await connect();
    w.commits[w.branches.main] = { "src/a.ts": "" };
    push({});
    await deliver(id, secret, "pullrequest:created", prEvent());
    expect(last()).toMatchObject({ state: "FAILED" });
    expect(last()?.description).toContain("not set up");

    w.statuses = [];
    w.pr.fork = true;
    await deliver(id, secret, "pullrequest:created", prEvent({ pullrequest: { ...prEvent().pullrequest, id: 7 } }));
    expect(w.statuses).toEqual([]);
    expect([...w.comments.values()].at(-1)).toContain("forks");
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
