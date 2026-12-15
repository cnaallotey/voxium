import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { database, type Sqlite } from "./test-db";
import type { D1Database } from "./d1";

let db: D1Database;
let raw: Sqlite;
const world = {
  /** Who GitHub says may open each repository now, by "repo login". */
  perms: new Set<string>(),
  resendDown: false,
  slackDown: false,
  mail: [] as Array<{ to: string; subject: string; text: string }>,
  slack: [] as string[],
  github: 0,
};

vi.mock("./env", () => ({
  getEnv: () => ({ DB: db, APP_URL: "https://vx.test", SESSION_SECRET: "session-secret", GITHUB_APP_ID: "1", GITHUB_APP_PRIVATE_KEY: "k", RESEND_API_KEY: "re_test", EMAIL_FROM: "v@vx.test" }),
  waitUntil: () => {},
}));
// An installation token needs the app's key; what GitHub then says about each person is the fetch below.
vi.mock("./github", async (original) => ({ ...(await original<typeof import("./github")>()), getInstallationToken: async () => "t" }));

const { buildDigests, metered, sendReminders, DIGEST_BATCH, QUERY_BUDGET } = await import("./digest");
const { saveNotifications } = await import("./notify");
const { cronToken } = await import("./cron");
const { POST: cronPost } = await import("../app/api/cron/route");
const env = async () => (await import("./env")).getEnv();
const HOOK = "https://hooks.slack.com/services/T0001ABCD/B0001ABCD/" + "abcdefghijklmnopqrstuvwx";

function stub() {
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status });
    if (url.startsWith("https://hooks.slack.com/")) {
      if (world.slackDown) return new Response("no", { status: 500 });
      world.slack.push(JSON.parse(String(init.body)).text);
      return new Response("ok");
    }
    if (url === "https://api.resend.com/emails") {
      if (world.resendDown) return json({}, 500);
      const b = JSON.parse(String(init.body));
      world.mail.push({ to: b.to[0], subject: b.subject, text: b.text });
      return json({ id: "x" });
    }
    const m = url.match(/^https:\/\/api\.github\.com\/repos\/(o\/[\w-]+)\/collaborators\/(\w+)\/permission$/);
    if (m) {
      world.github++;
      const id = (raw.prepare("SELECT github_id FROM users WHERE login = ?").all(m[2])[0] as { github_id: number }).github_id;
      return world.perms.has(`${m[1]} ${m[2]}`) ? json({ permission: "write", user: { id } }) : json({ message: "Not Found" }, 404);
    }
    return json({ message: `unexpected ${url}` }, 500);
  });
}

let nextUser = 1;
/** Someone with a verified address who asked for the digest, with access on record to these repositories. */
function person(login: string, repos: number[], opts: { suspended?: boolean; verified?: boolean; email?: string } = {}): number {
  const id = nextUser++;
  raw
    .prepare("INSERT INTO users (id, github_id, login, email, email_verified, suspended_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(id, 1000 + id, login, `${login}@example.com`, opts.verified === false ? 0 : 1, opts.suspended ? "2026-11-01 00:00:00" : null);
  raw.prepare("INSERT INTO memberships (user_id, org_id, role, state) VALUES (?, 1, 'member', 'active')").run(id);
  for (const r of repos) raw.prepare("INSERT INTO repo_access (user_id, repo_id, level) VALUES (?, ?, 'write')").run(id, r);
  raw.prepare("INSERT INTO notify_emails (user_id, email) VALUES (?, ?)").run(id, opts.email ?? `${login}@example.com`);
  return id;
}
function repo(id: number, exceptions: Array<{ rule: string; file: string; expires: string }> = []) {
  raw.prepare("INSERT INTO repos (id, org_id, github_repo_id, full_name, status) VALUES (?, 1, ?, ?, 'active')").run(id, 500 + id, `o/r${id}`);
  raw
    .prepare("INSERT INTO snapshots (repo_id, commit_sha, complete, new_count, baseline_count, excepted_count, warn_count, snapshot_json) VALUES (?, 'c', 1, 2, 5, 0, 0, ?)")
    .run(id, JSON.stringify({ modules: [], edges: [], rules: [], exceptions, overrides: [], totals: {} }));
}
const cron = async (body?: object) =>
  (cronPost as unknown as (r: Request) => Promise<Response>)(
    Object.assign(
      new Request("https://vx.test/api/cron", { method: "POST", headers: { "x-voxium-cron": await cronToken("session-secret") }, ...(body ? { body: JSON.stringify(body) } : {}) }),
      { nextUrl: new URL("https://vx.test/api/cron") },
    ),
  );
/** As if the last try were an hour ago. */
const anHourLater = () => raw.exec("UPDATE notify_sent SET created_at = datetime('now', '-61 minutes') WHERE key LIKE 'digest-try:%'");

beforeEach(() => {
  ({ db, raw } = database());
  raw.exec("INSERT INTO orgs (id, installation_id, account_login, account_type) VALUES (1, 3, 'o', 'Organization')");
  nextUser = 1;
  Object.assign(world, { perms: new Set(), resendDown: false, slackDown: false, mail: [], slack: [], github: 0 });
  stub();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the weekly digest", () => {
  it("goes to no suspended account, and lists only the repositories GitHub says the person can still open", async () => {
    repo(1);
    repo(2);
    person("dana", [1, 2]);
    person("sus", [1], { suspended: true });
    person("unverified", [1], { verified: false });
    world.perms = new Set(["o/r1 dana", "o/r1 sus", "o/r1 unverified"]);
    const emails = await buildDigests(await env(), new Date());
    expect(emails.map((e) => e.to)).toEqual(["dana@example.com"]);
    expect(emails[0].text).toContain("o/r1: 2 new violations, 5 accepted as debt");
    // Access on record to o/r2 is not enough: GitHub no longer lets dana open it.
    expect(emails[0].text).not.toContain("o/r2");
  });

  it("gives each repository's health score and change, and the organization's from those repositories alone", async () => {
    for (const id of [1, 2, 3]) repo(id);
    const snapshot = (n: number) => JSON.stringify({ modules: [], edges: [], rules: [{ id: "L", type: "layers", severity: "block", new: n, baseline: 0, excepted: 0, warn: 0 }], exceptions: [], overrides: [], totals: { files: 200, modules: 4 } });
    raw.prepare("UPDATE snapshots SET new_count = 0, baseline_count = 0, snapshot_json = ? WHERE repo_id = 1").run(snapshot(0));
    raw.prepare("UPDATE snapshots SET new_count = 500, baseline_count = 0, snapshot_json = ? WHERE repo_id = 3").run(snapshot(500));
    raw.prepare("INSERT INTO snapshots (repo_id, commit_sha, complete, snapshot_json, created_at, score, score_version) VALUES (1, 'b', 1, ?, datetime('now', '-8 days'), 96, 1)").run(snapshot(0));
    person("dana", [1, 2, 3]);
    world.perms = new Set(["o/r1 dana", "o/r2 dana"]);
    const { text } = (await buildDigests(await env(), new Date()))[0];
    expect(text).toContain("o/r1: 0 new violations, 0 accepted as debt; health score 100 (up 4 over a week)");
    // Without enough for a number, it says so.
    expect(text).toContain("o/r2: 2 new violations, 5 accepted as debt; no health score: the main branch has no code files that Voxium can check");
    // o/r3, which GitHub no longer lets dana open, has no part in it.
    expect(text).toContain("o, health score 100 out of 100 (up 4 over a week)\n");
  });

  it("goes only to the account's own address, whatever address was saved for it", async () => {
    repo(1);
    person("dana", [1], { email: "someone-else@evil.test" });
    world.perms = new Set(["o/r1 dana"]);
    expect((await buildDigests(await env(), new Date())).map((e) => e.to)).toEqual(["dana@example.com"]);
  });

  it("counts as sent only once it was, and is tried again on a later run when sending failed", async () => {
    repo(1);
    person("dana", [1]);
    world.perms = new Set(["o/r1 dana"]);
    world.resendDown = true;
    expect(await (await cron()).json()).toMatchObject({ sent: 0, failed: 1 });
    expect(raw.prepare("SELECT COUNT(*) AS n FROM notify_sent WHERE key LIKE 'digest:%'").all()).toEqual([{ n: 0 }]);
    world.resendDown = false;
    anHourLater();
    expect(await (await cron()).json()).toMatchObject({ sent: 1, failed: 0 });
    expect(world.mail.map((m) => m.to)).toEqual(["dana@example.com"]);
    // Once a week, however often it runs.
    anHourLater();
    expect(await (await cron()).json()).toMatchObject({ emails: [] });
    expect(world.mail).toHaveLength(1);
  });

  it("is sent a batch a run, within the queries a run may make, until everyone due has had theirs", async () => {
    const repos = Array.from({ length: 3 }, (_, i) => i + 1);
    for (const r of repos) repo(r);
    const people = Array.from({ length: DIGEST_BATCH + 20 }, (_, i) => person(`p${i}`, repos));
    world.perms = new Set(people.flatMap((_, i) => repos.map((r) => `o/r${r} p${i}`)));
    const meter = metered(db);
    const first = await buildDigests(await env(), new Date(), meter);
    expect(first).toHaveLength(DIGEST_BATCH);
    expect(meter.used()).toBeLessThan(QUERY_BUDGET);
    // The scheduled handler reports what its email binding sent; only those are claimed.
    expect(await (await cron({ sent: first.map((e) => e.key) })).json()).toEqual({ claimed: DIGEST_BATCH });
    const second = await buildDigests(await env(), new Date());
    expect(second).toHaveLength(20);
    expect(new Set([...first, ...second].map((e) => e.to)).size).toBe(DIGEST_BATCH + 20);
  });
});

describe("the hourly run", () => {
  it("claims a Slack reminder only once Slack took it", async () => {
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    repo(1, [{ rule: "L1", file: "src/a.ts", expires: soon }]);
    const lead = person("lead", [1]);
    await saveNotifications(await env(), 1, lead, HOOK, { proposal: true, violation: true, expiring: true, contract: true });
    world.slackDown = true;
    expect(await sendReminders(await env())).toBe(0);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM notify_sent").all()).toEqual([{ n: 0 }]);
    world.slackDown = false;
    expect(await sendReminders(await env())).toBe(1);
    expect(world.slack[0]).toContain("The exception to L1 for src/a.ts");
    expect(await sendReminders(await env())).toBe(0);
    expect(world.slack).toHaveLength(1);
  });

  it("prunes old notices and GitLab approvals", async () => {
    raw.exec("INSERT INTO notify_sent (key, created_at) VALUES ('digest:1:2020-W01', '2020-01-06 08:00:00'), ('digest:1:now', datetime('now'))");
    raw.exec("INSERT INTO gitlab_projects (id, org_id, host, project_id, path, default_branch, token_enc, hook_secret_hash) VALUES (1, 1, 'https://gitlab.com', 7, 'g/a', 'main', 'x', 'y')");
    raw.exec("INSERT INTO gitlab_approvals (gl_project_id, mr_iid, head_sha, user_id, username, created_at) VALUES (1, 3, 'old', 20, 'm', '2020-01-01 00:00:00'), (1, 3, 'new', 20, 'm', datetime('now'))");
    expect((await cron()).status).toBe(200);
    expect(raw.prepare("SELECT key FROM notify_sent WHERE key LIKE 'digest:1:%'").all()).toEqual([{ key: "digest:1:now" }]);
    expect(raw.prepare("SELECT head_sha FROM gitlab_approvals").all()).toEqual([{ head_sha: "new" }]);
  });

  it("refuses a call without the signature, and takes only digest keys from the scheduled handler", async () => {
    const res = await (cronPost as unknown as (r: Request) => Promise<Response>)(
      Object.assign(new Request("https://vx.test/api/cron", { method: "POST", headers: { "x-voxium-cron": "wrong" }, body: JSON.stringify({ sent: ["digest:1:2026-W48"] }) }), { nextUrl: new URL("https://vx.test/api/cron") }),
    );
    expect(res.status).toBe(404);
    expect(await (await cron({ sent: ["digest:1:2026-W48", "reminded:1:2026-11-29", 5] })).json()).toEqual({ claimed: 1 });
    expect(raw.prepare("SELECT key FROM notify_sent").all()).toEqual([{ key: "digest:1:2026-W48" }]);
  });
});
