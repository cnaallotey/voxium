import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { D1Database } from "./d1";
import { database, type Sqlite } from "./test-db";

let db: D1Database;
let raw: Sqlite;
const SECRET = "session-secret";
const world = {
  /** What each receiver answers, by host: a status, or what fetch throws. */
  answers: {} as Record<string, number | Error>,
  got: [] as Array<{ url: string; init: RequestInit; headers: Headers; body: string }>,
  mail: [] as Array<{ to: string; subject: string; text: string }>,
  owner: true,
  chargebee: false,
};
vi.mock("./env", () => ({
  getEnv: () => ({
    DB: db, APP_URL: "https://vx.test", SESSION_SECRET: SECRET, RESEND_API_KEY: "re", EMAIL_FROM: "v@vx.test",
    ...(world.chargebee ? { CHARGEBEE_SITE: "s", CHARGEBEE_API_KEY: "k" } : {}),
  }),
  waitUntil: () => {},
}));
vi.mock("./open-org", () => ({
  openOwnedOrg: async (id: string) => (world.owner && id === "1" ? { user: { id: 1, login: "boss" }, org: { id: 1, account_login: "acme", account_type: "Organization" }, token: "t" } : null),
}));

const { emitEvent, eventId, MAX_ATTEMPTS, MAX_GIVEN_UP, RETRY_BATCH, RETRY_PER_ENDPOINT, retryAt, retryDeliveries } = await import("./webhook-events");
const { raiseExpiring } = await import("./webhook-expiring");
const { metered } = await import("./digest");
const { signature, verifySignature, newSigningSecret } = await import("./webhook-sign");
const { gitlabBase } = await import("./gitlab");
const { webhookUrl } = await import("./public-url");
const { checkData } = await import("./webhook-payloads");
const { MAX_ENDPOINTS, pruneDeliveries } = await import("./webhook-store");
const { POST } = await import("../app/api/orgs/[id]/webhooks/route");
const env = () => ({ DB: db, APP_URL: "https://vx.test", SESSION_SECRET: SECRET, RESEND_API_KEY: "re", EMAIL_FROM: "v@vx.test" }) as never;

const rows = (sql: string, ...v: unknown[]) => raw.prepare(sql).all(...v) as Array<Record<string, any>>;
const audits = () => rows("SELECT action, detail FROM audit_log ORDER BY id");

async function form(fields: Array<[string, string]>, org = "1", origin = "https://vx.test") {
  const req = new Request(`https://vx.test/api/orgs/${org}/webhooks`, { method: "POST", headers: { origin, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });
  const res = await POST(req as never, { params: Promise.resolve({ id: org }) });
  const to = res.headers.get("location");
  return { res, error: to ? new URL(to).searchParams.get("error") : null, to: to ?? "" };
}
/** Add an endpoint as an Owner does, and return its id and the secret the next page shows. */
async function endpoint(host = "hooks.example.com", events = ["check.finished"], name = "dash") {
  const { res } = await form([["action", "create"], ["name", name], ["url", `https://${host}/in?key=s3cr3tkey`], ...events.map((e): [string, string] => ["event", e])]);
  expect(res.status).toBe(200);
  const page = await res.text();
  return { id: rows("SELECT MAX(id) AS id FROM webhook_endpoints")[0].id as number, secret: /whsec_[A-Za-z0-9+/=]+/.exec(page)![0], res };
}
const later = (hours: number, from = new Date()) => new Date(from.getTime() + hours * 3_600_000);

beforeEach(() => {
  ({ db, raw } = database());
  raw.exec(`INSERT INTO orgs (id, installation_id, account_login, account_type) VALUES (1, 3, 'acme', 'Organization'), (2, 4, 'rival', 'Organization');
    INSERT INTO users (id, github_id, login, email, email_verified) VALUES (1, 11, 'boss', 'boss@acme.test', 1), (2, 12, 'dev', 'dev@acme.test', 1);
    INSERT INTO memberships (user_id, org_id, role, state) VALUES (1, 1, 'owner', 'active'), (2, 1, 'member', 'active');`);
  Object.assign(world, { answers: {}, got: [], mail: [], owner: true, chargebee: false });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    if (url === "https://api.resend.com/emails") {
      const b = JSON.parse(String(init.body));
      world.mail.push({ to: b.to[0], subject: b.subject, text: b.text });
      return new Response("{}");
    }
    world.got.push({ url, init, headers: new Headers(init.headers), body: String(init.body) });
    const a = world.answers[new URL(url).hostname] ?? 200;
    if (a instanceof Error) throw a;
    return new Response(a === 204 ? null : "thanks", { status: a, headers: a === 302 ? { location: "http://169.254.169.254/" } : {} });
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("where a webhook may go", () => {
  it("is an https address on a public host name only", () => {
    const ok = (s: string) => webhookUrl(s, "https://vx.test");
    expect(ok("https://hooks.example.com/in?key=1")).toBe("https://hooks.example.com/in?key=1");
    expect(ok("https://EXAMPLE.com:443")).toBe("https://example.com/");
    for (const bad of [
      "http://example.com/", "ftp://example.com/", "example.com", "", "https://", "https://user:pw@example.com/", "https://example.com:8443/", "https://example.com/#x", "https://example.com/#",
      "https://localhost/", "https://127.0.0.1/", "https://2130706433/", "https://0x7f.1/", "https://127.1/", "https://10.0.0.1/", "https://169.254.169.254/latest", "https://[::1]/", "https://[::ffff:10.0.0.1]/",
      "https://printer.local/", "https://db.internal/", "https://x.localhost/", "https://router.lan/", "https://nas.home/", "https://intranet/", "https://localhost./", "https://example.com./", "https://a.in-addr.arpa/",
      "https://vx.test/api/cron", `https://example.com/${"a".repeat(2000)}`, "https://exa mple.com/",
    ])
      expect(ok(bad), bad).toBeNull();
    // The same host rules as a GitLab address, which allows neither a query.
    for (const bad of ["https://10.0.0.1", "https://git.internal", "https://git.example.com?x=1"]) expect(gitlabBase(bad), bad).toBeNull();
  });

  it("is judged again when it is sent to, and a redirect is not followed", async () => {
    const { id } = await endpoint();
    world.answers["hooks.example.com"] = 302;
    await emitEvent(env(), 1, "check.finished", "a", {});
    expect(world.got).toHaveLength(1);
    expect(world.got[0].init.redirect).toBe("manual");
    expect(world.got[0].init.signal).toBeInstanceOf(AbortSignal);
    expect(rows("SELECT state, status_code, error FROM webhook_deliveries")).toEqual([{ state: "pending", status_code: 302, error: "redirect not followed" }]);
    const { sealText } = await import("./notify");
    raw.prepare("UPDATE webhook_endpoints SET url_enc = ? WHERE id = ?").run(await sealText(SECRET, "https://10.0.0.1/", "hook-url"), id);
    await emitEvent(env(), 1, "check.finished", "b", {});
    expect(world.got).toHaveLength(1);
    expect(rows("SELECT error FROM webhook_deliveries ORDER BY id DESC LIMIT 1")).toEqual([{ error: "address not allowed" }]);
  });
});

describe("a signature", () => {
  it("is the one the Standard Webhooks specification gives for its example", async () => {
    expect(await signature("whsec_" + "MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw", "msg_p5jXN8AQM9LWM0D4loKWxJek", 1614265330, '{"test": 2432232314}')).toBe("v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=");
  });

  it("covers the id, the time and the body, and holds for five minutes", async () => {
    const { secret } = await endpoint();
    await emitEvent(env(), 1, "check.finished", "a", { n: 1 });
    const { headers, body } = world.got[0];
    const now = new Date();
    expect(await verifySignature(secret, headers, body, now)).toBe(true);
    expect(await verifySignature(newSigningSecret(), headers, body, now)).toBe(false);
    expect(await verifySignature(secret, headers, body.replace("1", "2"), now)).toBe(false);
    expect(await verifySignature(secret, headers, body, later(0.1))).toBe(false);
    for (const [h, v] of [["webhook-id", "evt_x"], ["webhook-timestamp", String(Math.floor(now.getTime() / 1000) + 1)]]) {
      const changed = new Headers(headers);
      changed.set(h, v);
      expect(await verifySignature(secret, changed, body, now), h).toBe(false);
    }
  });
});

describe("an event", () => {
  it("goes only to the organization's endpoints that chose it and are on, with the same id when raised again", async () => {
    await endpoint("a.example.com", ["check.finished"]);
    await endpoint("b.example.com", ["rules.changed"]);
    const off = await endpoint("c.example.com", ["check.finished"]);
    await form([["action", "off"], ["endpoint", String(off.id)]]);
    expect(await emitEvent(env(), 1, "check.finished", "k", { n: 1 })).toBe(1);
    expect(await emitEvent(env(), 2, "check.finished", "k", { n: 1 })).toBe(0);
    expect(world.got.map((g) => new URL(g.url).hostname)).toEqual(["a.example.com"]);
    const sent = JSON.parse(world.got[0].body);
    expect(sent).toMatchObject({ id: await eventId(1, "check.finished", "k"), type: "check.finished", organization: { id: 1, name: "acme" }, data: { n: 1 } });
    expect(world.got[0].headers.get("webhook-id")).toBe(sent.id);
    // GitHub delivered its own webhook twice.
    expect(await emitEvent(env(), 1, "check.finished", "k", { n: 1 })).toBe(0);
    expect(world.got).toHaveLength(1);
    expect(await eventId(2, "check.finished", "k")).not.toBe(sent.id);
    // The payload is not kept once it was taken.
    expect(rows("SELECT state, status_code, attempts, body FROM webhook_deliveries")).toEqual([{ state: "delivered", status_code: 200, attempts: 1, body: null }]);
  });

  it("of a check names rules and files, never a message or code", () => {
    const v = { id: "LAYER01:src/a.ts->pg", ruleId: "LAYER01", severity: "block", file: "src/a.ts", line: 3, message: "CODE import pg", fix: "CODE fix", rationale: "why" };
    const outcome = { state: "failure", newViolations: Array.from({ length: 60 }, () => v), baselineCount: 2, approvedBy: null, complete: true, warnings: [v], warningCount: 1 };
    const data = checkData({ host: "gitlab", id: 4, name: "g/p" }, { number: 7, commit: "c0", outcome: outcome as never }, "main", "https://vx.test/gitlab/4");
    expect(data.repository).toEqual({ id: "gl_4", host: "gitlab", name: "g/p" });
    expect(data.check).toMatchObject({ new_violations: 60, new_warnings: 1, known_issues: 2, result: "failure" });
    expect(data.check.violations).toHaveLength(50);
    expect(data.check.violations[0]).toEqual({ rule: "LAYER01", severity: "block", file: "src/a.ts", line: 3 });
    expect(JSON.stringify(data)).not.toContain("CODE");
  });

  it("never throws, whatever the receiver or the database does", async () => {
    await endpoint();
    world.answers["hooks.example.com"] = Object.assign(new Error("x"), { name: "TimeoutError" });
    expect(await emitEvent(env(), 1, "check.finished", "a", {})).toBe(0);
    expect(rows("SELECT error, status_code FROM webhook_deliveries")).toEqual([{ error: "no answer in time", status_code: null }]);
    expect(await emitEvent({ DB: {} } as never, 1, "check.finished", "a", {})).toBe(0);
  });
});

describe("retries", () => {
  it("wait longer after each failure, and then give up", () => {
    const now = new Date("2026-12-15T10:00:00Z");
    const waits = Array.from({ length: MAX_ATTEMPTS }, (_, i) => retryAt(i + 1, now)).map((d) => d && Math.round((d.getTime() - now.getTime()) / 3_600_000));
    expect(waits).toEqual([1, 2, 4, 8, 16, null]);
  });

  it("send the same id with a new time, and stop once it was taken", async () => {
    const { secret } = await endpoint();
    world.answers["hooks.example.com"] = 500;
    const t0 = new Date("2026-12-15T10:00:20Z");
    await emitEvent(env(), 1, "check.finished", "a", { n: 1 }, t0);
    expect(await retryDeliveries(env(), later(0.5, t0))).toBe(0);
    expect(world.got).toHaveLength(1);
    world.answers["hooks.example.com"] = 204;
    const t1 = new Date("2026-12-15T11:00:00Z");
    expect(await retryDeliveries(env(), t1)).toBe(1);
    expect(world.got[1].headers.get("webhook-id")).toBe(world.got[0].headers.get("webhook-id"));
    expect(world.got[1].body).toBe(world.got[0].body);
    expect(await verifySignature(secret, world.got[1].headers, world.got[1].body, t1)).toBe(true);
    expect(rows("SELECT state, attempts, status_code, body, next_at FROM webhook_deliveries")).toEqual([{ state: "delivered", attempts: 2, status_code: 204, body: null, next_at: null }]);
    expect(await retryDeliveries(env(), later(100, t1))).toBe(0);
  });

  it("are claimed, so that two runs at once send each one once", async () => {
    await endpoint();
    world.answers["hooks.example.com"] = 500;
    await emitEvent(env(), 1, "check.finished", "a", {});
    await Promise.all([retryDeliveries(env(), later(2)), retryDeliveries(env(), later(2))]);
    expect(world.got).toHaveLength(2);
  });

  it("turn off an endpoint that keeps failing, tell its Owners once, and leave the others alone", async () => {
    const bad = await endpoint("down.example.com", ["check.finished"], "broken");
    await endpoint("up.example.com", ["check.finished"], "fine");
    world.answers["down.example.com"] = new Error("refused");
    let now = new Date();
    for (let i = 0; i < MAX_GIVEN_UP + 1; i++) await emitEvent(env(), 1, "check.finished", `e${i}`, {}, now);
    for (let i = 1; i < MAX_ATTEMPTS; i++) {
      expect(rows("SELECT active FROM webhook_endpoints WHERE id = ?", bad.id)).toEqual([{ active: 1 }]);
      now = later(20, now);
      await retryDeliveries(env(), now);
    }
    expect(rows("SELECT name, active FROM webhook_endpoints ORDER BY id")).toEqual([{ name: "broken", active: 0 }, { name: "fine", active: 1 }]);
    // What still waited is given up with it, and no payload stays.
    expect(rows("SELECT COUNT(*) AS n FROM webhook_deliveries WHERE state = 'pending' OR body IS NOT NULL")).toEqual([{ n: 0 }]);
    expect(world.mail).toHaveLength(1);
    expect(world.mail[0]).toMatchObject({ to: "boss@acme.test", subject: 'acme: the webhook "broken" was turned off' });
    expect(world.mail[0].text).not.toContain("s3cr3tkey");
    expect(audits().at(-1)).toMatchObject({ action: "webhook_turned_off" });
    const before = world.got.length;
    await emitEvent(env(), 1, "check.finished", "after", {}, now);
    expect(world.got.length - before).toBe(1);
    await form([["action", "on"], ["endpoint", String(bad.id)]]);
    expect(rows("SELECT active, failures, disabled_at FROM webhook_endpoints WHERE id = ?", bad.id)).toEqual([{ active: 1, failures: 0, disabled_at: null }]);
  });

  it("forget earlier failures once something is taken", async () => {
    const { id } = await endpoint();
    raw.prepare("UPDATE webhook_endpoints SET failures = ? WHERE id = ?").run(MAX_GIVEN_UP - 1, id);
    await emitEvent(env(), 1, "check.finished", "a", {});
    expect(rows("SELECT failures FROM webhook_endpoints")).toEqual([{ failures: 0 }]);
  });

  it("are a bounded number a run, shared between endpoints, in few queries", async () => {
    for (let i = 0; i < MAX_ENDPOINTS; i++) await endpoint(`h${i}.example.com`);
    for (let i = 0; i < MAX_ENDPOINTS; i++) world.answers[`h${i}.example.com`] = 500;
    for (let i = 0; i < 6; i++) await emitEvent(env(), 1, "check.finished", `e${i}`, {});
    world.got = [];
    const meter = metered(db);
    await retryDeliveries({ ...(env() as object), DB: meter.db } as never, later(2));
    expect(world.got.length).toBe(Math.min(RETRY_BATCH, MAX_ENDPOINTS * RETRY_PER_ENDPOINT));
    expect(meter.used()).toBeLessThan(RETRY_BATCH + 5);
  });

  it("cost one query when nobody listens", async () => {
    const meter = metered(db);
    await emitEvent({ ...(env() as object), DB: meter.db } as never, 1, "check.finished", "a", {});
    expect(meter.used()).toBe(1);
  });

  it("leave a log of two weeks", async () => {
    await endpoint();
    await emitEvent(env(), 1, "check.finished", "old", {}, later(-24 * 15));
    await emitEvent(env(), 1, "check.finished", "new", {});
    await pruneDeliveries(db);
    expect(rows("SELECT event_id FROM webhook_deliveries")).toEqual([{ event_id: await eventId(1, "check.finished", "new") }]);
  });
});

describe("exceptions about to expire", () => {
  it("are told once, a repository at a time, and only to who asked", async () => {
    await endpoint("hooks.example.com", ["exception.expiring"]);
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const far = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    for (const [id, org] of [[1, 1], [2, 1], [3, 2]]) {
      raw.prepare("INSERT INTO repos (id, org_id, github_repo_id, full_name, status) VALUES (?, ?, ?, ?, 'active')").run(id, org, 500 + id, `o/r${id}`);
      raw.prepare("INSERT INTO snapshots (repo_id, commit_sha, complete, new_count, baseline_count, excepted_count, warn_count, snapshot_json) VALUES (?, 'c', 1, 0, 0, 0, 0, ?)")
        .run(id, JSON.stringify({ exceptions: [{ rule: "L1", file: "src/a.ts", expires: soon }, { rule: "L2", file: "src/b.ts", expires: far }], overrides: [] }));
    }
    expect(await raiseExpiring(env(), new Date(), metered(db))).toBe(2);
    expect(world.got.map((g) => JSON.parse(g.body).data.repository.name)).toEqual(["o/r1", "o/r2"]);
    expect(JSON.parse(world.got[0].body).data.expiring).toEqual([{ kind: "exception", rule: "L1", file: "src/a.ts", expires: soon }]);
    expect(await raiseExpiring(env(), new Date(), metered(db))).toBe(0);
    expect(await raiseExpiring(env(), later(24), metered(db))).toBe(0);
  });
});

describe("managing webhooks", () => {
  it("shows the secret once, and keeps it and the address sealed", async () => {
    const { secret, res } = await endpoint();
    expect(res.headers.get("cache-control")).toBe("no-store");
    const all = JSON.stringify(rows("SELECT * FROM webhook_endpoints")) + JSON.stringify(audits());
    expect(all).not.toContain(secret.slice(6));
    expect(all).not.toContain("s3cr3tkey");
    expect(rows("SELECT url_host, url_hint FROM webhook_endpoints")).toEqual([{ url_host: "hooks.example.com", url_hint: "…tkey" }]);
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { developerSettings, WebhooksCard } = await import("../components/webhook-settings");
    const page = renderToStaticMarkup(WebhooksCard({ orgId: 1, endpoints: (await developerSettings(db, 1)).endpoints }));
    expect(page).toContain("Sends to hooks.example.com");
    expect(page).not.toContain("s3cr3tkey");
    expect(page).not.toContain("whsec_");
  });

  it("is for an Owner, from this site, with a name, a public address, an event and the plan", async () => {
    const create = (over: Record<string, string> = {}) => Object.entries({ action: "create", name: "dash", url: "https://hooks.example.com/", event: "check.finished", ...over });
    world.owner = false;
    expect((await form(create())).error).toMatch(/Only an Owner/);
    world.owner = true;
    expect((await form(create(), "1", "https://evil.test")).error).toMatch(/did not come from Voxium/);
    expect((await form(create({ name: "" }))).error).toMatch(/Name the webhook/);
    expect((await form(create({ url: "https://10.0.0.1/" }))).error).toMatch(/public host name/);
    expect((await form(create({ event: "ping" }))).error).toMatch(/at least one event/);
    world.chargebee = true;
    expect((await form(create())).error).toMatch(/needs the Team plan/);
    expect(rows("SELECT * FROM webhook_endpoints")).toEqual([]);
    world.chargebee = false;
    for (let i = 0; i < MAX_ENDPOINTS; i++) await endpoint();
    expect((await form(create())).error).toMatch(/already/);
  });

  it("finds no endpoint of another organization", async () => {
    raw.exec("INSERT INTO webhook_endpoints (id, org_id, name, url_enc, url_host, url_hint, secret_enc, events) VALUES (9, 2, 'theirs', 'x', 'h', 'h', 'x', '[]')");
    for (const action of ["test", "remove", "secret", "off", "events"]) expect((await form([["action", action], ["endpoint", "9"], ["event", "check.finished"]])).error, action).toMatch(/not found/);
    expect(rows("SELECT name, active FROM webhook_endpoints")).toEqual([{ name: "theirs", active: 1 }]);
  });

  it("sends a test, replaces the secret and removes it, and logs each change", async () => {
    const { id, secret } = await endpoint();
    const at = (action: string): Array<[string, string]> => [["action", action], ["endpoint", String(id)]];
    expect((await form(at("test"))).to).toContain("sent=webhook");
    expect(JSON.parse(world.got[0].body).type).toBe("ping");
    world.answers["hooks.example.com"] = 404;
    expect((await form(at("test"))).error).toBe("The test was not taken: refused (status 404).");
    // A test is tried once, and is no mark against the endpoint.
    expect(rows("SELECT event, state FROM webhook_deliveries")).toEqual([{ event: "ping", state: "delivered" }, { event: "ping", state: "failed" }]);
    expect(rows("SELECT failures FROM webhook_endpoints")).toEqual([{ failures: 0 }]);
    const fresh = /whsec_[A-Za-z0-9+/=]+/.exec(await (await form(at("secret"))).res.text())![0];
    expect(fresh).not.toBe(secret);
    await emitEvent(env(), 1, "check.finished", "a", {});
    const last = world.got.at(-1)!;
    expect(await verifySignature(fresh, last.headers, last.body, new Date())).toBe(true);
    await form([...at("events"), ["event", "rules.changed"], ["event", "nonsense"]]);
    expect(rows("SELECT events FROM webhook_endpoints")).toEqual([{ events: '["rules.changed"]' }]);
    await form(at("remove"));
    expect(rows("SELECT * FROM webhook_endpoints")).toEqual([]);
    expect(rows("SELECT * FROM webhook_deliveries")).toEqual([]);
    expect(audits().map((a) => a.action)).toEqual(["webhook_created", "webhook_changed", "webhook_changed", "webhook_removed"]);
  });
});
