import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { database, type Sqlite } from "./test-db";
import type { D1Database } from "./d1";

let db: D1Database;
let raw: Sqlite;
let cookie: string | undefined;
let mail: Array<{ to: string; subject: string; text: string }> = [];

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (n: string) => (n === "voxium_session" && cookie ? { value: cookie } : undefined) }) }));
vi.mock("./env", () => ({
  getEnv: () => ({ DB: db, APP_URL: "https://vx.test", SESSION_SECRET: "session-secret", ADMIN_EMAILS: " Boss@Example.com , ops@example.com" }),
  waitUntil: () => {},
}));
vi.mock("./mail", () => ({ sendMail: async (_e: unknown, m: { to: string; subject: string; text: string }) => (mail.push(m), true) }));

const accounts = await import("./accounts");
accounts.setRoundsForTests(1000);
const { createSessionToken } = await import("./session");
const { currentUser } = await import("./auth");
const { isAdmin } = await import("./admin");
const { signedIn } = await import("./start-session");
const { POST: act } = await import("../app/api/admin/users/[id]/route");
const { default: AdminPage } = await import("../app/(app)/admin/page");
const { default: UsersPage } = await import("../app/(app)/admin/users/page");
const { orgAnalytics } = await import("./analytics");

const user = (id: number) => raw.prepare("SELECT * FROM users WHERE id = ?").all(id)[0] as Record<string, unknown>;
async function account(email: string, verified = true) {
  const u = (await accounts.createAccount(db, { email, verified, login: email, name: null }))!;
  return u;
}
async function signIn(id: number) {
  const u = user(id) as { id: number; login: string; session_version: number };
  cookie = await createSessionToken("session-secret", { uid: u.id, login: u.login, sv: u.session_version });
}
const post = async (id: number, fields: Record<string, string>) => {
  const res = await (act as unknown as (r: never, c: never) => Promise<Response>)(
    Object.assign(
      new Request("https://vx.test/api", { method: "POST", headers: { origin: "https://vx.test", "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() }),
      { cookies: { get: () => undefined } },
    ) as never,
    { params: Promise.resolve({ id: String(id) }) } as never,
  );
  return new URL(res.headers.get("location")!);
};
const html = async (p: Promise<JSX.Element>) => renderToStaticMarkup(await p);

beforeEach(() => {
  ({ db, raw } = database());
  cookie = undefined;
  mail = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("the admin platform", () => {
  it("is for the verified addresses ADMIN_EMAILS lists, and nobody else", async () => {
    const boss = await account("boss@example.com");
    const fake = await account("ops@example.com", false);
    const dev = await account("dev@example.com");
    expect(isAdmin({ ADMIN_EMAILS: "boss@example.com" }, user(boss.id) as never)).toBe(true);
    expect(isAdmin({ ADMIN_EMAILS: "ops@example.com" }, user(fake.id) as never)).toBe(false);
    expect(isAdmin({ ADMIN_EMAILS: undefined }, user(boss.id) as never)).toBe(false);
    await signIn(dev.id);
    await expect(html(AdminPage())).rejects.toThrow("NOT_FOUND");
    expect((await post(dev.id, { action: "suspend", reason: "spam" })).pathname).toBe("/dashboard");
    await signIn(boss.id);
    expect(await html(AdminPage())).toContain("Accounts");
    const list = await html(UsersPage({ searchParams: Promise.resolve({ q: "dev@" }) }));
    expect(list).toContain("dev@example.com");
    expect(list).not.toContain("ops@example.com");
  });

  it("suspends an account: its sessions end and it cannot sign in, until the suspension is lifted", async () => {
    const boss = await account("boss@example.com");
    const dev = await account("dev@example.com");
    await signIn(dev.id);
    expect((await currentUser())?.id).toBe(dev.id);
    const devCookie = cookie;
    await signIn(boss.id);
    expect((await post(dev.id, { action: "suspend", reason: "x" })).searchParams.get("error")).toMatch(/Say why/);
    expect((await post(dev.id, { action: "suspend", reason: "Sends spam invitations" })).searchParams.get("done")).toBe("suspended");
    cookie = devCookie;
    expect(await currentUser()).toBeNull();
    const again = await signedIn({ DB: db, APP_URL: "https://vx.test", SESSION_SECRET: "session-secret" } as never, user(dev.id) as never, "/dashboard");
    expect(new URL(again.headers.get("location")!).searchParams.get("error")).toMatch(/suspended/);
    await signIn(boss.id);
    await post(dev.id, { action: "unsuspend" });
    await signIn(dev.id);
    expect((await currentUser())?.id).toBe(dev.id);
    expect(raw.prepare("SELECT action FROM admin_audit ORDER BY id").all()).toEqual([{ action: "suspended" }, { action: "unsuspended" }]);
  });

  it("does not suspend, sign out or delete itself or another admin", async () => {
    const boss = await account("boss@example.com");
    const ops = await account("ops@example.com");
    await signIn(boss.id);
    expect((await post(ops.id, { action: "suspend", reason: "because" })).searchParams.get("error")).toMatch(/another admin/);
    expect((await post(boss.id, { action: "delete", confirm: "boss@example.com" })).searchParams.get("error")).toMatch(/themselves/);
    expect((await post(boss.id, { action: "signout" })).searchParams.get("error")).toMatch(/Sign yourself out/);
    expect(user(ops.id).suspended_at).toBeNull();
  });

  it("deletes an account only when its address is typed, and never a workspace's only Owner", async () => {
    const boss = await account("boss@example.com");
    const dev = await account("dev@example.com");
    const { createWorkspace } = await import("./workspaces");
    const ws = (await createWorkspace(db, dev.id, "Solo team"))!;
    await signIn(boss.id);
    expect((await post(dev.id, { action: "delete", confirm: "someone@else.com" })).searchParams.get("error")).toMatch(/Type the account/);
    expect((await post(dev.id, { action: "delete", confirm: "dev@example.com" })).searchParams.get("error")).toMatch(/only Owner of Solo team/);
    raw.prepare("DELETE FROM memberships WHERE org_id = ?").run(ws);
    expect((await post(dev.id, { action: "delete", confirm: "DEV@example.com" })).searchParams.get("done")).toBe("deleted");
    expect(raw.prepare("SELECT COUNT(*) AS n FROM users WHERE id = ?").all(dev.id)).toEqual([{ n: 0 }]);
    expect(raw.prepare("SELECT action, detail FROM admin_audit").all()).toEqual([{ action: "deleted", detail: "dev@example.com dev@example.com" }]);
  });

  it("sends a reset link and marks an address verified", async () => {
    const boss = await account("boss@example.com");
    const dev = await account("dev@example.com", false);
    await signIn(boss.id);
    expect((await post(dev.id, { action: "send_reset" })).searchParams.get("error")).toMatch(/verified address/);
    await post(dev.id, { action: "verify_email" });
    expect(user(dev.id).email_verified).toBe(1);
    await post(dev.id, { action: "send_reset" });
    expect(mail.at(-1)).toMatchObject({ to: "dev@example.com", subject: "Set a new Voxium password" });
  });
});

describe("analytics", () => {
  it("add up the repositories someone can open, a day and a week", async () => {
    const dev = await account("dev@example.com");
    raw.exec("INSERT INTO orgs (id, installation_id, account_login, account_type) VALUES (1, 3, 'o', 'Organization')");
    raw.exec("INSERT INTO repos (id, org_id, github_repo_id, full_name, status) VALUES (1, 1, 77, 'o/a', 'active'), (2, 1, 78, 'o/b', 'active'), (3, 1, 79, 'o/hidden', 'active')");
    raw.prepare("INSERT INTO memberships (user_id, org_id, role, state) VALUES (?, 1, 'member', 'active')").run(dev.id);
    raw.prepare("INSERT INTO repo_access (user_id, repo_id, level) VALUES (?, 1, 'write'), (?, 2, 'read')").run(dev.id, dev.id);
    const ago = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().replace("T", " ").slice(0, 19);
    const snap = (repo: number, at: string, fresh: number, debt: number, rules: unknown[] = []) =>
      raw
        .prepare("INSERT INTO snapshots (repo_id, commit_sha, complete, new_count, baseline_count, excepted_count, warn_count, snapshot_json, created_at) VALUES (?, ?, 1, ?, ?, 0, 0, ?, ?)")
        .run(repo, `c${at}`, fresh, debt, JSON.stringify({ modules: [{ name: "ui", files: 1, layer: 0, debt }], edges: [], rules, exceptions: [], overrides: [], totals: {} }), at);
    snap(1, ago(20), 0, 10);
    snap(1, ago(2), 1, 8, [{ id: "L1", type: "layers", severity: "block", new: 1, baseline: 8, excepted: 0, warn: 0 }]);
    snap(2, ago(10), 0, 5, [{ id: "L1", type: "layers", severity: "block", new: 0, baseline: 5, excepted: 0, warn: 0 }]);
    snap(3, ago(2), 50, 500);
    const check = (repo: number, state: string, d: number) =>
      raw.prepare("INSERT INTO analyses (repo_id, kind, summary_json, created_at) VALUES (?, 'pr_check', ?, ?)").run(repo, JSON.stringify({ state }), ago(d));
    check(1, "success", 1);
    check(1, "failure", 3);
    check(2, "success", 5);
    check(3, "failure", 1);
    const a = await orgAnalytics(db, dev.id, 1);
    expect(a.sources).toBe(2);
    expect(a.now).toMatchObject({ debt: 13, fresh: 1 });
    expect(a.trend.at(-1)).toMatchObject({ debt: 13, fresh: 1 });
    // 14 days ago only o/a had a snapshot; 5 days ago o/b had one too, and o/a's newer one was still to come.
    expect(a.trend.at(-15)).toMatchObject({ debt: 10 });
    expect(a.trend.at(-6)).toMatchObject({ debt: 15 });
    expect(a.trend[0]).toMatchObject({ debt: 0 });
    expect(a.checks30).toBe(3);
    expect(a.passRate30).toBeCloseTo(2 / 3);
    expect(a.rules).toEqual([{ id: "L1", violations: 14, sources: 2 }]);
    expect(a.weeks.reduce((n, w) => n + w.passed + w.failed, 0)).toBe(3);
  });
});
