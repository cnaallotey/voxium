import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { database, type Sqlite } from "./test-db";
import type { D1Database } from "./d1";
import type { UserRow } from "./store";

let db: D1Database;
let raw: Sqlite;
let me: UserRow | null = null;
let mail: Array<{ to: string; subject: string; text: string }> = [];
let ip = "1.1.1.1";

vi.mock("./env", () => ({
  getEnv: () => ({
    DB: db,
    APP_URL: "https://vx.test",
    SESSION_SECRET: "session-secret",
    GITHUB_CLIENT_ID: "gh",
    GOOGLE_CLIENT_ID: "g-id",
    GOOGLE_CLIENT_SECRET: "g-secret",
    GITHUB_APP_SLUG: "voxium",
  }),
  waitUntil: () => {},
}));
vi.mock("./auth", () => ({ currentUser: async () => me }));
vi.mock("./mail", () => ({ sendMail: async (_env: unknown, m: { to: string; subject: string; text: string }) => (mail.push(m), true) }));

const accounts = await import("./accounts");
accounts.setRoundsForTests(1000);
const { readSessionToken, SESSION_COOKIE } = await import("./session");
const { githubRepoLevel, githubStanding } = await import("./access");
const { POST: signup } = await import("../app/api/auth/signup/route");
const { GET: verify } = await import("../app/api/auth/verify/route");
const { POST: passwordLogin } = await import("../app/api/auth/password/route");
const { POST: forgot } = await import("../app/api/auth/forgot/route");
const { POST: reset } = await import("../app/api/auth/reset/route");
const { GET: oauthStart } = await import("../app/api/auth/oauth/[provider]/route");
const { GET: oauthBack } = await import("../app/api/auth/oauth/[provider]/callback/route");
const { POST: settingsSignin } = await import("../app/api/settings/signin/route");
const { POST: createWs } = await import("../app/api/workspaces/route");
const { POST: membersPost } = await import("../app/api/orgs/[id]/members/route");
const { POST: acceptInvite } = await import("../app/api/invites/accept/route");
const { GET: holdInvite } = await import("../app/api/invites/hold/route");
const { POST: changeEmail } = await import("../app/api/settings/email/route");
const { POST: logout, GET: logoutLink } = await import("../app/api/auth/logout/route");
const { GET: githubBack } = await import("../app/api/auth/callback/route");

type Handler = (req: never, ctx?: never) => Promise<Response>;
const form = async (h: unknown, fields: Record<string, string>, params: object = {}, cookie?: string) =>
  (h as Handler)(
    Object.assign(
      new Request("https://vx.test/api", {
        method: "POST",
        headers: { origin: "https://vx.test", "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": ip },
        body: new URLSearchParams(fields).toString(),
      }),
      { cookies: cookieJar(cookie) },
    ) as never,
    { params: Promise.resolve(params) } as never,
  );
const get = async (h: unknown, url: string, params: object = {}, cookie?: string) =>
  (h as Handler)(Object.assign(new Request(url, { headers: cookie ? { cookie } : {} }), { nextUrl: new URL(url), cookies: cookieJar(cookie) }) as never, { params: Promise.resolve(params) } as never);
function cookieJar(header?: string) {
  const map = new Map((header ?? "").split("; ").filter(Boolean).map((c) => c.split("=") as [string, string]));
  return { get: (n: string) => (map.has(n) ? { value: map.get(n)! } : undefined) };
}
const where = (res: Response) => new URL(res.headers.get("location")!);
const session = async (res: Response) => {
  const c = /voxium_session=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")?.[1];
  return c ? readSessionToken("session-secret", decodeURIComponent(c)) : null;
};
/** The cookie a sign-up sets, which the browser that signed up sends back with its link. */
const browserOf = (res: Response) => `voxium_verify=${/voxium_verify=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")![1]}`;
const linkIn = (text: string, path: string) => new RegExp(`https://vx\\.test${path}\\?token=([A-Za-z0-9_-]{43})`).exec(text)![1];
const user = (id: number) => raw.prepare("SELECT * FROM users WHERE id = ?").all(id)[0] as UserRow;

beforeEach(() => {
  ({ db, raw } = database());
  me = null;
  mail = [];
  ip = "1.1.1.1";
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("passwords and links", () => {
  it("hash passwords with a salt, and check them", async () => {
    const h = await accounts.hashPassword("correct horse battery", 1000);
    expect(h).toMatch(/^pbkdf2-sha256\$1000\$/);
    expect(await accounts.hashPassword("correct horse battery", 1000)).not.toBe(h);
    expect(await accounts.verifyPassword("correct horse battery", h)).toBe(true);
    expect(await accounts.verifyPassword("correct horse batterz", h)).toBe(false);
    expect(await accounts.verifyPassword("x", "md5$1$a$b")).toBe(false);
    expect(accounts.passwordProblem("short")).toMatch(/at least 10/);
    expect(accounts.passwordProblem("aaaaaaaaaaaa")).toMatch(/different/);
    expect(accounts.passwordProblem("dana-loves-cats-2026", "dana@example.com")).toMatch(/email/);
    expect(accounts.passwordProblem("a long and fine password")).toBeNull();
  });

  it("make links that work once, before they run out", async () => {
    const t = await accounts.issueToken(db, { purpose: "reset", email: "a@b.co", user_id: null });
    expect(JSON.stringify(raw.prepare("SELECT * FROM email_tokens").all())).not.toContain(t);
    expect(await accounts.useToken(db, t, "verify")).toBeNull();
    expect(await accounts.useToken(db, t, "reset")).toMatchObject({ email: "a@b.co" });
    expect(await accounts.useToken(db, t, "reset")).toBeNull();
    const old = await accounts.issueToken(db, { purpose: "reset", email: "a@b.co" }, new Date(Date.now() - 2 * 3_600_000));
    expect(await accounts.useToken(db, old, "reset")).toBeNull();
  });

  it("give accounts without GitHub an id no GitHub check can match", async () => {
    const u = (await accounts.createAccount(db, { email: "dana@example.com", verified: true, login: "dana@example.com", name: null }))!;
    expect(u.github_id).toBeLessThan(0);
    expect(await accounts.createAccount(db, { email: "dana@example.com", verified: true, login: "x", name: null })).toBeNull();
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => (calls.push(url), new Response(JSON.stringify({ permission: "admin", user: { id: 1 } }))));
    expect(await githubRepoLevel("t", "o/r", { ...u, login: "torvalds" })).toBeNull();
    expect(await githubStanding("t", { account_type: "Organization", account_login: "o", account_id: 1 } as never, { ...u, login: "torvalds" })).toBe("outside");
    expect(calls).toEqual([]);
  });
});

describe("email and password", () => {
  it("signs up, verifies the address by its link, and signs in", async () => {
    const res = await form(signup, { email: "Dana@Example.com", password: "a long and fine password", name: "Dana" });
    expect(where(res).pathname).toBe("/check-email");
    expect(mail).toHaveLength(1);
    expect(mail[0].to).toBe("dana@example.com");
    // Not before the address is verified: a new link is sent instead, for this browser.
    const again = await form(passwordLogin, { email: "dana@example.com", password: "a long and fine password" }, {}, browserOf(res));
    expect(where(again).pathname).toBe("/check-email");
    const token = linkIn(mail.at(-1)!.text, "/api/auth/verify");
    const done = await get(verify, `https://vx.test/api/auth/verify?token=${token}`, {}, browserOf(again));
    expect(where(done).pathname).toBe("/onboarding");
    expect((await session(done))?.uid).toBe(1);
    expect(user(1)).toMatchObject({ email: "dana@example.com", email_verified: 1 });
    const login = await form(passwordLogin, { email: "dana@example.com", password: "a long and fine password" });
    expect((await session(login))?.uid).toBe(1);
    expect(where(await form(passwordLogin, { email: "dana@example.com", password: "wrong password here" })).searchParams.get("error")).toMatch(/do not match/);
    expect(where(await form(passwordLogin, { email: "nobody@example.com", password: "wrong password here" })).searchParams.get("error")).toMatch(/do not match/);
    // The same answer for an address that has an account: it gets an email instead.
    expect(where(await form(signup, { email: "dana@example.com", password: "another fine password" })).pathname).toBe("/check-email");
    expect(mail.at(-1)!.text).toMatch(/already has an account/);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM users").all()).toEqual([{ n: 1 }]);
  });

  it("limits attempts at signing in", async () => {
    await form(signup, { email: "dana@example.com", password: "a long and fine password" });
    for (let i = 0; i < 10; i++) await form(passwordLogin, { email: "dana@example.com", password: "nope nope nope" });
    expect(where(await form(passwordLogin, { email: "dana@example.com", password: "a long and fine password" })).searchParams.get("error")).toMatch(/Too many attempts/);
  });

  it("resets a password by its link, and ends every session made before", async () => {
    const up = await form(signup, { email: "dana@example.com", password: "a long and fine password" });
    await get(verify, `https://vx.test/api/auth/verify?token=${linkIn(mail[0].text, "/api/auth/verify")}`, {}, browserOf(up));
    const before = (await session(await form(passwordLogin, { email: "dana@example.com", password: "a long and fine password" })))!;
    expect(where(await form(forgot, { email: "nobody@example.com" })).pathname).toBe("/check-email");
    expect(mail).toHaveLength(1);
    await form(forgot, { email: "dana@example.com" });
    const token = linkIn(mail.at(-1)!.text, "/reset");
    expect(where(await form(reset, { token, password: "short" })).searchParams.get("error")).toMatch(/at least/);
    const after = await session(await form(reset, { token, password: "a brand new password" }));
    expect(after?.sv).toBe((before.sv ?? 0) + 1);
    expect(user(1).session_version).toBe(after!.sv);
    expect(where(await form(reset, { token, password: "a brand new password" })).searchParams.get("error")).toMatch(/run out or was used/);
    expect((await session(await form(passwordLogin, { email: "dana@example.com", password: "a brand new password" })))?.uid).toBe(1);
  });
});

describe("links sent by email cannot hand over an account", () => {
  const ATTACKER = "attacker password 1";
  const VICTIM = "my own secret phrase 2";
  const verifyBy = (text: string, cookie?: string) => get(verify, `https://vx.test/api/auth/verify?token=${linkIn(text, "/api/auth/verify")}`, {}, cookie);
  const logsIn = async (password: string) => (await session(await form(passwordLogin, { email: "victim@example.com", password })))?.uid ?? null;

  it("signing up again before the address is verified puts the new password in place, ending the old one, only when the link is used", async () => {
    // Someone who does not own the address signs up with it first.
    await form(signup, { email: "victim@example.com", password: ATTACKER });
    const attackersLink = mail[0].text;
    const svBefore = user(1).session_version;
    // Its owner signs up, in their own browser.
    const mine = await form(signup, { email: "victim@example.com", password: VICTIM });
    expect(mail).toHaveLength(2);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM users").all()).toEqual([{ n: 1 }]);
    // Nothing changes before the link is used.
    expect(await accounts.verifyPassword(ATTACKER, (await accounts.passwordHash(db, 1))!)).toBe(true);
    const done = await verifyBy(mail[1].text, browserOf(mine));
    expect((await session(done))?.uid).toBe(1);
    expect(user(1)).toMatchObject({ email: "victim@example.com", email_verified: 1 });
    expect(user(1).session_version).toBeGreaterThan(svBefore);
    expect(await logsIn(ATTACKER)).toBeNull();
    expect(await logsIn(VICTIM)).toBe(1);
    // The first link stopped working when the second was sent.
    expect(where(await verifyBy(attackersLink)).searchParams.get("error")).toMatch(/run out or was used/);
  });

  it("a sign-up link opened in another browser signs nobody in, and asks the clicker for the password", async () => {
    const theirs = await form(signup, { email: "victim@example.com", password: ATTACKER });
    // The owner of the address opens the link someone else asked for: a browser without that sign-up's cookie, or another one.
    for (const cookie of [undefined, "voxium_verify=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"]) {
      await form(passwordLogin, { email: "victim@example.com", password: ATTACKER }, {}, browserOf(theirs));
      const res = await verifyBy(mail.at(-1)!.text, cookie);
      expect(await session(res)).toBeNull();
      expect(where(res).pathname).toBe("/reset");
      expect(where(res).searchParams.get("for")).toBe("verify");
      expect(user(1).email_verified).toBe(0);
      expect(await logsIn(ATTACKER)).toBeNull();
    }
    // Choosing a password there confirms the address and ends the one before.
    const chosen = await form(reset, { token: where(await verifyBy((await form(passwordLogin, { email: "victim@example.com", password: ATTACKER }, {}, browserOf(theirs)), mail.at(-1)!.text))).searchParams.get("token")!, password: VICTIM });
    expect((await session(chosen))?.uid).toBe(1);
    expect(user(1).email_verified).toBe(1);
    expect(await logsIn(ATTACKER)).toBeNull();
    expect(await logsIn(VICTIM)).toBe(1);
  });

  it("an address-change link names the account, needs that account signed in, and starts no session", async () => {
    me = (await accounts.createAccount(db, { email: "old@example.com", verified: true, login: "old@example.com", name: "Dana" }))!;
    await accounts.setPassword(db, me.id, "a long and fine password");
    me = user(me.id);
    const owner = me;
    await form(changeEmail, { email: "new@example.com", password: "a long and fine password" });
    const link = mail.at(-1)!.text;
    expect(link).toMatch(/account old@example\.com/);
    const other = (await accounts.createAccount(db, { email: "x@example.com", verified: true, login: "x@example.com", name: null }))!;
    for (const who of [null, other]) {
      me = who;
      const res = await verifyBy(link);
      expect(await session(res)).toBeNull();
      expect(where(res).pathname).toBe("/signin");
      expect(where(res).searchParams.get("error")).toMatch(/changes the email address of the Voxium account Dana/);
      expect(user(owner.id).email).toBe("old@example.com");
    }
    me = owner;
    const res = await verifyBy(link);
    expect(await session(res)).toBeNull();
    expect(res.headers.get("set-cookie") ?? "").not.toMatch(/voxium_session/);
    expect(`${where(res).pathname}${where(res).hash}`).toBe("/settings#email");
    expect(user(owner.id)).toMatchObject({ email: "new@example.com", email_verified: 1 });
  });

  it("reset links stop working after a new password or address, and a reset never changes the address", async () => {
    me = (await accounts.createAccount(db, { email: "old@example.com", verified: true, login: "old@example.com", name: null }))!;
    await accounts.setPassword(db, me.id, "a long and fine password");
    me = user(me.id);
    await form(forgot, { email: "old@example.com" });
    const first = linkIn(mail.at(-1)!.text, "/reset");
    await form(settingsSignin, { action: "password", current: "a long and fine password", password: "a brand new password" });
    expect(where(await form(reset, { token: first, password: "attacker sets this" })).searchParams.get("error")).toMatch(/run out or was used/);
    await form(forgot, { email: "old@example.com" });
    const second = linkIn(mail.at(-1)!.text, "/reset");
    me = user(me.id);
    await form(changeEmail, { email: "new@example.com", password: "a brand new password" });
    await verifyBy(mail.at(-1)!.text);
    expect(user(me.id).email).toBe("new@example.com");
    expect(where(await form(reset, { token: second, password: "attacker sets this" })).searchParams.get("error")).toMatch(/run out or was used/);
    // A link for the old address, however it came about, neither works nor sets the address back.
    const stale = await accounts.issueToken(db, { purpose: "reset", email: "old@example.com", user_id: me.id });
    expect(where(await form(reset, { token: stale, password: "attacker sets this" })).pathname).toBe("/forgot");
    expect(user(me.id).email).toBe("new@example.com");
    expect(await accounts.verifyPassword("a brand new password", (await accounts.passwordHash(db, me.id))!)).toBe(true);
  });

  it("hashes with at most the rounds hosted Workers allow, and checks older hashes with their own rounds", async () => {
    expect(accounts.PBKDF2_ROUNDS).toBe(100_000);
    const older = await accounts.hashPassword("correct horse battery", 2000);
    expect(older).toMatch(/^pbkdf2-sha256\$2000\$/);
    expect(await accounts.verifyPassword("correct horse battery", older)).toBe(true);
  });
});

describe("signing out", () => {
  const send = (h: unknown, origin: string) =>
    (h as (r: never) => Promise<Response>)(new Request("https://vx.test/api/auth/logout", { method: "POST", headers: { origin } }) as never);

  it("is a form from Voxium that ends every copy of the session; a link only leads to it", async () => {
    me = (await accounts.createAccount(db, { email: "dana@example.com", verified: true, login: "dana@example.com", name: null }))!;
    const sv = user(me.id).session_version;
    const link = await (logoutLink as () => Promise<Response>)();
    expect(where(link).pathname).toBe("/signout");
    expect(link.headers.get("set-cookie")).toBeNull();
    const elsewhere = await send(logout, "https://evil.test");
    expect(where(elsewhere).pathname).toBe("/signout");
    expect(elsewhere.headers.get("set-cookie")).toBeNull();
    expect(user(me.id).session_version).toBe(sv);
    const out = await send(logout, "https://vx.test");
    expect(where(out).pathname).toBe("/");
    expect(out.headers.get("set-cookie")).toMatch(/voxium_session=;/);
    expect(user(me.id).session_version).toBe(sv + 1);
  });
});

describe("signing in with GitHub", () => {
  let calls: string[] = [];
  function githubAs(gh: { id: number; login: string }) {
    calls = [];
    vi.stubGlobal("fetch", async (url: string) => {
      calls.push(url);
      if (url === "https://github.com/login/oauth/access_token") return new Response(JSON.stringify({ access_token: "ut" }));
      if (url === "https://api.github.com/user") return new Response(JSON.stringify({ ...gh, name: null, avatar_url: null }));
      if (url.startsWith("https://api.github.com/user/installations")) return new Response(JSON.stringify({ installations: [] }));
      return new Response("{}", { status: 500 });
    });
  }
  const back = () => get(githubBack, "https://vx.test/api/auth/callback?code=c&state=s", {}, "voxium_oauth_state=s");

  it("never swaps the GitHub account linked to an account for another", async () => {
    const a = (await accounts.createAccount(db, { email: "a@example.com", verified: true, login: "a@example.com", name: null }))!;
    raw.prepare("UPDATE users SET github_id = 5, login = 'ann' WHERE id = ?").run(a.id);
    me = user(a.id);
    githubAs({ id: 6, login: "mallory" });
    const res = await back();
    expect(where(res).pathname).toBe("/settings");
    expect(where(res).searchParams.get("error")).toMatch(/linked to another GitHub account/);
    expect(user(a.id)).toMatchObject({ github_id: 5, login: "ann" });
    expect(await session(res)).toBeNull();
    // The same GitHub account again is fine.
    githubAs({ id: 5, login: "ann" });
    expect(where(await back()).pathname).not.toBe("/signin");
  });

  it("says a GitHub account that belongs to another Voxium account is linked elsewhere", async () => {
    await upsertGithub(5, "ann");
    const b = (await accounts.createAccount(db, { email: "b@example.com", verified: true, login: "b@example.com", name: null }))!;
    me = user(b.id);
    githubAs({ id: 5, login: "ann" });
    const res = await back();
    expect(where(res).searchParams.get("error")).toMatch(/signs in to another Voxium account/);
    expect(user(b.id).github_id).toBeLessThan(0);
    expect(await accounts.linkGithub(db, b.id, { id: 5, login: "ann", name: null, avatar_url: null })).toBe("taken");
  });

  it("gives a suspended account no session and syncs nothing for it", async () => {
    const u = await upsertGithub(5, "ann");
    raw.prepare("UPDATE users SET suspended_at = datetime('now') WHERE id = ?").run(u);
    githubAs({ id: 5, login: "ann" });
    const res = await back();
    expect(await session(res)).toBeNull();
    expect(where(res).searchParams.get("error")).toMatch(/suspended/);
    expect(calls.some((c) => c.includes("/user/installations"))).toBe(false);
  });

  async function upsertGithub(id: number, login: string): Promise<number> {
    raw.prepare("INSERT INTO users (github_id, login) VALUES (?, ?)").run(id, login);
    return (raw.prepare("SELECT id FROM users WHERE github_id = ?").all(id)[0] as { id: number }).id;
  }
});

describe("signing in with Google", () => {
  const google = (profile: object) =>
    vi.stubGlobal("fetch", async (url: string) => {
      if (url === "https://oauth2.googleapis.com/token") return new Response(JSON.stringify({ access_token: "at" }));
      if (url.startsWith("https://openidconnect.googleapis.com/")) return new Response(JSON.stringify(profile));
      return new Response("{}", { status: 500 });
    });
  async function through(mode = "login", cookieOverride?: (c: string) => string) {
    const start = await get(oauthStart, `https://vx.test/api/auth/oauth/google${mode === "link" ? "?mode=link" : ""}`, { provider: "google" });
    const to = where(start);
    expect(to.origin).toBe("https://accounts.google.com");
    expect(to.searchParams.get("code_challenge_method")).toBe("S256");
    const cookie = /voxium_oauth=([^;]+)/.exec(start.headers.get("set-cookie")!)![1];
    const c = `voxium_oauth=${cookieOverride ? cookieOverride(cookie) : cookie}`;
    return get(oauthBack, `https://vx.test/api/auth/oauth/google/callback?code=c&state=${to.searchParams.get("state")}`, { provider: "google" }, c);
  }

  it("makes an account for a new person, and signs the same one in again", async () => {
    google({ sub: "g-1", email: "Lee@Example.com", email_verified: true, name: "Lee" });
    const first = await through();
    expect(where(first).searchParams.get("error")).toBeNull();
    expect(where(first).pathname).toBe("/onboarding");
    expect(user(1)).toMatchObject({ email: "lee@example.com", email_verified: 1, login: "google:lee" });
    expect((await session(await through()))?.uid).toBe(1);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM users").all()).toEqual([{ n: 1 }]);
  });

  it("never joins an account by its address alone, and refuses a state that does not match", async () => {
    await accounts.createAccount(db, { email: "lee@example.com", verified: true, login: "lee@example.com", name: null });
    google({ sub: "g-2", email: "lee@example.com", email_verified: true });
    expect(where(await through()).searchParams.get("error")).toMatch(/already uses lee@example.com/);
    expect(where(await through("login", (c) => c.replace(/\.[^.]+\.([^.]+)$/, ".wrongstate.$1"))).searchParams.get("error")).toMatch(/did not finish/);
    // Signed in, the owner links it.
    me = user(1);
    expect(where(await through("link")).pathname).toBe("/settings");
    expect(raw.prepare("SELECT provider, user_id FROM user_identities").all()).toEqual([{ provider: "google", user_id: 1 }]);
    me = null;
    expect((await session(await through()))?.uid).toBe(1);
  });

  it("does not take an address the provider has not verified", async () => {
    google({ sub: "g-3", email: "boss@example.com", email_verified: false });
    await through();
    expect(user(1).email).toBeNull();
  });
});

describe("ways to sign in, and workspaces", () => {
  async function verified(email: string): Promise<UserRow> {
    const u = (await accounts.createAccount(db, { email, verified: true, login: email, name: null }))!;
    await accounts.setPassword(db, u.id, "a long and fine password");
    return user(u.id);
  }

  it("keeps the last way to sign in, and asks for the current password to change it", async () => {
    google({});
    me = (await accounts.createAccount(db, { email: null, verified: false, login: "google:lee", name: null }))!;
    await accounts.linkIdentity(db, me.id, "google", "g-1", null);
    expect(where(await form(settingsSignin, { action: "unlink", provider: "google" })).searchParams.get("error")).toMatch(/only way to sign in/);
    me = await verified("dana@example.com");
    expect(where(await form(settingsSignin, { action: "password", current: "wrong", password: "a brand new password" })).searchParams.get("error")).toMatch(/not right/);
    const ok = await form(settingsSignin, { action: "password", current: "a long and fine password", password: "a brand new password" });
    expect((await session(ok))?.sv).toBe(user(me.id).session_version);
  });

  it("are created with their creator as Owner, and people join by an invitation to their verified address", async () => {
    me = await verified("owner@example.com");
    const made = await form(createWs, { name: "Platform team" });
    expect(where(made).pathname).toMatch(/^\/orgs\/\d+\/settings$/);
    const org = raw.prepare("SELECT id, installation_id, account_type FROM orgs").all()[0] as { id: number; installation_id: number; account_type: string };
    expect(org.account_type).toBe("Workspace");
    expect(org.installation_id).toBeLessThan(0);
    await form(membersPost, { action: "invite", email: "new@example.com", role: "team_leader" }, { id: String(org.id) });
    const token = linkIn(mail.at(-1)!.text, "/invite");
    // Someone else, signed in, cannot take it.
    me = await verified("other@example.com");
    expect(where(await form(acceptInvite, { token })).searchParams.get("error")).toMatch(/for new@example.com/);
    me = await verified("new@example.com");
    expect(where(await form(acceptInvite, { token })).pathname).toBe(`/orgs/${org.id}/settings`);
    expect(raw.prepare("SELECT role FROM memberships WHERE user_id = ? AND org_id = ?").all(me.id, org.id)).toEqual([{ role: "team_leader" }]);
    expect(where(await form(acceptInvite, { token })).searchParams.get("error")).toMatch(/run out|used/);
    // A Team Leader cannot change people; the only Owner cannot leave the workspace without one.
    expect(where(await form(membersPost, { action: "invite", email: "x@example.com", role: "owner" }, { id: String(org.id) })).searchParams.get("error")).toMatch(/Only an Owner/);
    me = user(1);
    expect(where(await form(membersPost, { action: "role", user: "1", role: "member" }, { id: String(org.id) })).searchParams.get("error")).toMatch(/at least one Owner/);
    expect(where(await form(membersPost, { action: "remove", user: "1" }, { id: String(org.id) })).searchParams.get("error")).toMatch(/at least one Owner/);
    await form(membersPost, { action: "role", user: "3", role: "owner" }, { id: String(org.id) });
    expect(where(await form(membersPost, { action: "remove", user: "1" }, { id: String(org.id) })).pathname).toBe("/dashboard");
  });
});

describe("changing an email address, and joining from an invitation", () => {
  async function verified(email: string): Promise<UserRow> {
    const u = (await accounts.createAccount(db, { email, verified: true, login: email, name: null }))!;
    await accounts.setPassword(db, u.id, "a long and fine password");
    return user(u.id);
  }

  it("changes the address only once the new one is confirmed, and tells the old one", async () => {
    me = await verified("old@example.com");
    expect(where(await form(changeEmail, { email: "new@example.com", password: "wrong one" })).searchParams.get("error")).toMatch(/not right/);
    expect(where(await form(changeEmail, { email: "new@example.com", password: "a long and fine password" })).searchParams.get("sent")).toBe("new@example.com");
    expect(mail.at(-1)!.to).toBe("new@example.com");
    expect(user(me.id).email).toBe("old@example.com");
    const done = await get(verify, `https://vx.test/api/auth/verify?token=${linkIn(mail.at(-1)!.text, "/api/auth/verify")}`);
    expect(where(done).searchParams.get("error")).toBeNull();
    expect(user(me.id)).toMatchObject({ email: "new@example.com", email_verified: 1 });
    expect(mail.at(-1)).toMatchObject({ to: "old@example.com", subject: "Your Voxium email address changed" });
    // An address another account has: the same answer, and no link.
    await verified("taken@example.com");
    const sentBefore = mail.length;
    expect(where(await form(changeEmail, { email: "taken@example.com", password: "a long and fine password" })).searchParams.get("sent")).toBe("taken@example.com");
    expect(mail.length).toBe(sentBefore);
  });

  it("brings someone who signs up from an invitation straight back to it", async () => {
    me = await verified("owner@example.com");
    await form(createWs, { name: "Platform team" });
    const org = (raw.prepare("SELECT id FROM orgs").all()[0] as { id: number }).id;
    await form(membersPost, { action: "invite", email: "guest@example.com", role: "member" }, { id: String(org) });
    const invite = linkIn(mail.at(-1)!.text, "/invite");
    me = null;
    const held = await get(holdInvite, `https://vx.test/api/invites/hold?to=signup&token=${invite}`);
    expect(where(held).pathname).toBe("/signup");
    expect(where(held).searchParams.get("email")).toBe("guest@example.com");
    const cookie = `voxium_invite=${/voxium_invite=([^;]+)/.exec(held.headers.get("set-cookie")!)![1]}`;
    const up = await form(signup, { email: "guest@example.com", password: "a long and fine password" });
    const back = await get(verify, `https://vx.test/api/auth/verify?token=${linkIn(mail.at(-1)!.text, "/api/auth/verify")}`, {}, `${cookie}; ${browserOf(up)}`);
    expect(`${where(back).pathname}${where(back).search}`).toBe(`/invite?token=${invite}`);
    me = user((await session(back))!.uid);
    const accepted = await form(acceptInvite, { token: invite });
    expect(where(accepted).pathname).toBe(`/orgs/${org}/settings`);
    expect(accepted.headers.get("set-cookie")).toMatch(/voxium_invite=;/);
    expect(raw.prepare("SELECT role FROM memberships WHERE user_id = ? AND org_id = ?").all(me.id, org)).toEqual([{ role: "member" }]);
    // A link that no longer stands is not held, and does not lead anywhere after signing in.
    expect(where(await get(holdInvite, `https://vx.test/api/invites/hold?to=signin&token=${invite}`)).pathname).toBe("/invite");
  });
});

function google(profile: object) {
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "https://oauth2.googleapis.com/token") return new Response(JSON.stringify({ access_token: "at" }));
    if (url.startsWith("https://openidconnect.googleapis.com/")) return new Response(JSON.stringify(profile));
    return new Response("{}", { status: 500 });
  });
}
