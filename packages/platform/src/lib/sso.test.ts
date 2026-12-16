import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { b64urlEncode } from "./crypto";
import type { D1Database } from "./d1";
import { database, type Sqlite } from "./test-db";

let db: D1Database;
let raw: Sqlite;
/** The browser's cookies, as the last answer left them. */
let jar: Map<string, string>;
let mail: Array<{ to: string; subject: string; text: string }> = [];
let chargebee = false;

vi.mock("next/headers", () => ({ cookies: async () => ({ get: (n: string) => (jar.has(n) ? { value: jar.get(n)! } : undefined) }) }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock("./env", () => ({
  getEnv: () => ({ DB: db, APP_URL: "https://vx.test", SESSION_SECRET: "session-secret", GITHUB_CLIENT_ID: "gh", GITHUB_APP_ID: "1", GITHUB_APP_SLUG: "vx", ADMIN_EMAILS: "ann@acme.com", ...(chargebee ? { CHARGEBEE_SITE: "s", CHARGEBEE_API_KEY: "k" } : {}) }),
  waitUntil: () => {},
}));
vi.mock("./mail", () => ({ sendMail: async (_e: unknown, m: { to: string; subject: string; text: string }) => (mail.push(m), true) }));
vi.mock("./github", async (original) => ({ ...(await original<typeof import("./github")>()), getInstallationToken: async () => "inst" }));

const accounts = await import("./accounts");
accounts.setRoundsForTests(1000);
const { createSessionToken } = await import("./session");
const { currentUser } = await import("./auth");
const { currentAdmin } = await import("./admin");
const { openMemberOrg, openOwnedOrg, openSsoOrg } = await import("./open-org");
const { openRepo } = await import("./open-repo");
const { mailAccess } = await import("./session-access");
const { getUser, listOrgsForUser, listReposForUser } = await import("./store");
const { dnsProves, companyDomain, recordValue } = await import("./sso");
const { joinWorkspace } = await import("./workspaces");
const { POST: start } = await import("../app/api/auth/sso/route");
const { GET: back } = await import("../app/api/auth/sso/callback/[org]/route");
const { POST: setup } = await import("../app/api/orgs/[id]/sso/route");
const { POST: passwordLogin } = await import("../app/api/auth/password/route");
const { POST: settingsSignin } = await import("../app/api/settings/signin/route");
const { POST: settingsEmail } = await import("../app/api/settings/email/route");
const { POST: settingsNotify } = await import("../app/api/settings/notifications/route");
const { POST: createWs } = await import("../app/api/workspaces/route");
const { POST: acceptInvite } = await import("../app/api/invites/accept/route");
const { POST: membersPost } = await import("../app/api/orgs/[id]/members/route");
const { GET: githubBack } = await import("../app/api/auth/callback/route");
const { GET: oauthStart } = await import("../app/api/auth/oauth/[provider]/route");
const { default: SsoPage } = await import("../app/(auth)/sso/page");
const { default: OrgSsoPage } = await import("../app/(app)/orgs/[id]/sso/page");
const { default: SettingsPage } = await import("../app/(app)/settings/page");
const { default: Dashboard } = await import("../app/(app)/dashboard/page");

// ---- A browser ----

type Handler = (req: never, ctx?: never) => Promise<Response>;
async function send(h: unknown, url: string, init: RequestInit, params: object): Promise<URL> {
  const req = Object.assign(new Request(url, init), { nextUrl: new URL(url), cookies: { get: (n: string) => (jar.has(n) ? { value: jar.get(n)! } : undefined) } });
  const res = await (h as Handler)(req as never, { params: Promise.resolve(params) } as never);
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(";");
    const [name, value] = [pair.slice(0, pair.indexOf("=")), decodeURIComponent(pair.slice(pair.indexOf("=") + 1))];
    if (!value || /max-age=0|expires=thu, 01 jan 1970/i.test(c)) jar.delete(name);
    else jar.set(name, value);
  }
  return new URL(res.headers.get("location")!);
}
const post = (h: unknown, fields: Record<string, string>, params: object = {}, origin = "https://vx.test") =>
  send(h, "https://vx.test/api", { method: "POST", headers: { origin, "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": "1.1.1.1" }, body: new URLSearchParams(fields).toString() }, params);
const get = (h: unknown, url: string, params: object = {}) => send(h, url, {}, params);
const error = (u: URL) => u.searchParams.get("error") ?? "";
const html = async (p: Promise<JSX.Element>) => renderToStaticMarkup(await p);
/** Run something in a browser of its own. */
async function elsewhere<T>(f: () => Promise<T>, cookies = new Map<string, string>()): Promise<T> {
  const mine = jar;
  jar = cookies;
  try {
    return await f();
  } finally {
    jar = mine;
  }
}

// ---- A provider ----

const ISSUER = "https://acme.okta.com";
let key: CryptoKey;
let jwk: JsonWebKey;
/** Who the provider says is signed in, and what it puts in the token. */
let person: Record<string, unknown>;
let issuer: string;
let nonce: string;
let dns: Record<string, unknown>;
let github: (url: string) => Response | null;
let providerDown = false;
const tokenAsked: URLSearchParams[] = [];

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
async function idToken(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const body = { iss: issuer, aud: "client", exp: now + 300, iat: now, nonce, email_verified: true, ...person };
  const data = `${b64urlEncode(JSON.stringify({ alg: "RS256", kid: "k" }))}.${b64urlEncode(JSON.stringify(body))}`;
  return `${data}.${b64urlEncode(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(data))))}`;
}
async function fakeFetch(input: string | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  if (url.startsWith("https://cloudflare-dns.com/")) return json(dns);
  if (url.startsWith("https://api.github.com/") || url.startsWith("https://github.com/")) return github(url) ?? json({}, 404);
  if (!url.startsWith(issuer.replace(/\/$/, "")) || providerDown) throw new Error(`unreachable ${url}`);
  if (url.endsWith("/.well-known/openid-configuration")) return json({ issuer, authorization_endpoint: `${ISSUER}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys` });
  if (url.endsWith("/keys")) return json({ keys: [jwk] });
  const form = new URLSearchParams(String(init?.body));
  tokenAsked.push(form);
  if (new Headers(init?.headers).get("authorization") !== `Basic ${btoa("client:top-secret")}`) return json({ error: "invalid_client" }, 401);
  return form.get("code") === "good" ? json({ id_token: await idToken(), access_token: "at" }) : json({ error: "invalid_grant" }, 400);
}

/** Go to the provider and come back. */
async function through(fields: Record<string, string>, more = ""): Promise<URL> {
  const to = await post(start, fields);
  if (to.pathname !== "/authorize") return to;
  nonce = to.searchParams.get("nonce")!;
  return get(back, `${to.searchParams.get("redirect_uri")}?code=good&state=${to.searchParams.get("state")}${more}`, { org: to.searchParams.get("redirect_uri")!.split("/").pop()! });
}

// ---- People and organizations ----

const PASSWORD = "correct horse battery";
async function account(email: string, password: string | null = PASSWORD): Promise<number> {
  const u = (await accounts.createAccount(db, { email, verified: true, login: email, name: null }))!;
  if (password) await accounts.setPassword(db, u.id, password);
  return u.id;
}
async function signInAs(id: number): Promise<void> {
  const u = (await getUser(db, id))!;
  jar = new Map([["voxium_session", await createSessionToken("session-secret", { uid: id, login: u.login, sv: u.session_version })]]);
}
const workspace = (id: number, name: string) => raw.exec(`INSERT INTO orgs (id, installation_id, account_login, account_type) VALUES (${id}, ${-id}, '${name}', 'Workspace')`);
const join = (userId: number, orgId: number, role: string) => raw.prepare("INSERT INTO memberships (user_id, org_id, role, state) VALUES (?, ?, ?, 'active')").run(userId, orgId, role);
const one = (sql: string, ...v: unknown[]) => (raw.prepare(sql).all(...v)[0] ?? null) as Record<string, unknown> | null;
const role = (userId: number, orgId: number) => one("SELECT role, via_sso FROM memberships WHERE user_id = ? AND org_id = ?", userId, orgId);
const idOf = (email: string) => one("SELECT id FROM users WHERE email = ?", email)?.id as number;
const actions = (orgId = 1) => (raw.prepare("SELECT action FROM audit_log WHERE org_id = ? ORDER BY id").all(orgId) as Array<{ action: string }>).map((r) => r.action);
const orgs = async () => (await listOrgsForUser(db, (await currentUser())!)).map((o) => o.id);
const act = (action: string, fields: Record<string, string> = {}, org = 1) => post(setup, { action, ...fields }, { id: String(org) });
const SAVE = { issuer: ISSUER, client_id: "client", client_secret: "top-secret" };
const ANN = { sub: "ann", email: "ann@acme.com", name: "Ann" };
const OWNER = { sub: "owner", email: "owner@acme.com" };

async function proveDomain(domain: string, org = 1): Promise<URL> {
  if (!one("SELECT id FROM org_sso_domains WHERE org_id = ? AND domain = ?", org, domain)) await act("add_domain", { domain }, org);
  const row = one("SELECT id, token FROM org_sso_domains WHERE org_id = ? AND domain = ?", org, domain)!;
  dns = { Status: 0, Answer: [{ name: `_voxium.${domain}.`, type: 16, data: `"${recordValue(row.token as string)}"` }] };
  return act("verify_domain", { domain: String(row.id) }, org);
}
/** The organization's Owner, signed in their own way, with single sign-on set up, tested and on. */
let owner: number;
async function turnedOn(org = 1): Promise<void> {
  await signInAs(owner);
  await act("save", SAVE, org);
  await proveDomain("acme.com", org);
  person = OWNER;
  await through({ org: String(org) });
  expect(error(await act("enable", {}, org))).toBe("");
}

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  key = pair.privateKey;
  const { kty, n, e } = await crypto.subtle.exportKey("jwk", pair.publicKey);
  jwk = { kty, n, e, kid: "k" } as JsonWebKey;
}, 60_000);
beforeEach(async () => {
  ({ db, raw } = database());
  jar = new Map();
  mail = [];
  chargebee = providerDown = false;
  issuer = ISSUER;
  github = () => null;
  dns = { Status: 3 };
  tokenAsked.length = 0;
  vi.stubGlobal("fetch", fakeFetch);
  vi.spyOn(console, "error").mockImplementation(() => {});
  workspace(1, "Acme");
  workspace(2, "Other");
  owner = await account("owner@acme.com");
  join(owner, 1, "owner");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("setting up single sign-on", () => {
  it("goes in steps that cannot be skipped, each in the log", async () => {
    await signInAs(owner);
    expect(error(await act("enable"))).toContain("Prove a domain");
    expect(error(await act("save", SAVE))).toBe("");
    expect(one("SELECT * FROM org_sso")).toMatchObject({ issuer: ISSUER, client_id: "client", enabled: 0, required: 0, tested_at: null });
    expect(JSON.stringify(one("SELECT * FROM org_sso"))).not.toContain("top-secret");
    expect(error(await act("enable"))).toContain("Prove a domain");
    expect(error(await proveDomain("acme.com"))).toBe("");
    expect(error(await act("enable"))).toContain("sign in through the provider once");
    // Nobody else can use it while it is off.
    await elsewhere(async () => expect(error(await through({ email: "ann@acme.com" }))).toContain("No organization"));
    person = OWNER;
    expect((await through({ org: "1" })).pathname).toBe("/orgs/1/sso");
    expect(error(await act("enable"))).toBe("");
    expect(one("SELECT enabled, required FROM org_sso")).toEqual({ enabled: 1, required: 0 });
    expect(actions()).toEqual(["sso_connected", "sso_domain_added", "sso_domain_verified", "sso_linked", "sso_tested", "sso_enabled"]);
    expect(await html(OrgSsoPage({ params: Promise.resolve({ id: "1" }), searchParams: Promise.resolve({}) }))).toContain("Require single sign-on");
  });

  it("refuses an address that is private, public to anyone, or not a provider, and a wrong secret", async () => {
    await signInAs(owner);
    for (const bad of ["http://acme.okta.com", "https://127.0.0.1", "https://idp.internal", "nonsense"]) expect(error(await act("save", { ...SAVE, issuer: bad }))).toContain("public host name");
    expect(error(await act("save", { ...SAVE, issuer: "https://login.microsoftonline.com/common/v2.0" }))).toContain("Anyone can have an account");
    expect(error(await act("save", { ...SAVE, issuer: "https://nothing.example.com" }))).toContain("could not be reached");
    expect(error(await act("save", { ...SAVE, client_secret: "wrong" }))).toContain("did not take");
    expect(one("SELECT * FROM org_sso")).toBeNull();
  });

  it("keeps the secret only for the provider it was given for", async () => {
    await turnedOn();
    expect(error(await act("save", { issuer: ISSUER, client_id: "client" }))).toBe("");
    expect(one("SELECT enabled FROM org_sso")).toEqual({ enabled: 1 });
    expect(error(await act("save", { issuer: "https://evil.example.com", client_id: "client" }))).toContain("Give the client secret");
  });

  it("is for an Owner signed in their own way, from Voxium's own page, on the Organization plan", async () => {
    const member = await account("m@x.com");
    join(member, 1, "team_leader");
    await signInAs(member);
    expect(error(await act("save", SAVE))).toContain("Only an Owner");
    expect(await openSsoOrg(1)).toBeNull();
    await signInAs(owner);
    expect(error(await post(setup, { action: "save", ...SAVE }, { id: "1" }, "https://evil.example"))).toContain("did not come from Voxium");
    expect(error(await act("save", SAVE, 2))).toContain("Only an Owner");
    chargebee = true;
    expect(error(await act("save", SAVE))).toContain("needs the Organization plan");
  });

  it("starts over with another client, so that nobody stays linked to it", async () => {
    await turnedOn();
    await act("require");
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (u: string, i?: RequestInit) => (String(u).endsWith("/token") ? json({ error: "invalid_grant" }, 400) : real(u, i)));
    expect(error(await act("save", { ...SAVE, client_id: "client2" }))).toBe("");
    expect(one("SELECT enabled, required, tested_at FROM org_sso")).toEqual({ enabled: 0, required: 0, tested_at: null });
    expect(one("SELECT * FROM org_sso_identities")).toBeNull();
    expect((await currentUser())!.access!.proofs).toEqual([]);
  });
});

describe("an email domain", () => {
  it("is proved by a TXT record of that very name and value", async () => {
    const name = "_voxium.acme.com";
    const ask = async (Answer: unknown, Status = 0) => ((dns = { Status, Answer }), dnsProves("acme.com", "tok"));
    expect(await ask([{ name, type: 16, data: '"voxium-verification=tok"' }])).toBe(true);
    expect(await ask([{ name: `${name}.`, type: 16, data: '"voxium-veri" "fication=tok"' }])).toBe(true);
    expect(await ask([{ name, type: 16, data: '"voxium-verification=other"' }, { name, type: 16, data: '"x voxium-verification=tok"' }])).toBe(false);
    expect(await ask([{ name: "elsewhere.example.com", type: 16, data: '"voxium-verification=tok"' }])).toBe(false);
    expect(await ask([{ name, type: 5, data: '"voxium-verification=tok"' }])).toBe(false);
    expect(await ask(undefined, 3)).toBe(false);
    expect(await ask(undefined, 2)).toBeNull();
    expect([" @Acme.com. ", "a.b.co.uk"].map(companyDomain)).toEqual(["acme.com", "a.b.co.uk"]);
    for (const bad of ["acme", "acme..com", "1.2.3.4", "a b.com", "acme.com/x", "ann@acme.com"]) expect(companyDomain(bad), bad).toBeNull();
  });

  it("belongs to one organization at most, the first to prove it", async () => {
    join(owner, 2, "owner");
    await signInAs(owner);
    // Both may list it.
    await act("add_domain", { domain: "acme.com" }, 2);
    expect(error(await proveDomain("acme.com", 1))).toBe("");
    expect(error(await proveDomain("acme.com", 2))).toContain("Another organization");
    expect(one("SELECT verified_at FROM org_sso_domains WHERE org_id = 2")).toEqual({ verified_at: null });
    // And once taken, it cannot even be listed.
    await act("remove_domain", { domain: String(one("SELECT id FROM org_sso_domains WHERE org_id = 2")!.id) }, 2);
    expect(error(await act("add_domain", { domain: "acme.com" }, 2))).toContain("Another organization");
    // Another organization's domain cannot be named in a form.
    const theirs = String(one("SELECT id FROM org_sso_domains WHERE org_id = 1")!.id);
    expect(error(await act("remove_domain", { domain: theirs }, 2))).toContain("not found");
  });

  it("stays unproved without the record", async () => {
    await signInAs(owner);
    await act("add_domain", { domain: "acme.com" });
    const domain = String(one("SELECT id FROM org_sso_domains")!.id);
    expect(error(await act("verify_domain", { domain }))).toContain("not there yet");
    dns = { Status: 2 };
    expect(error(await act("verify_domain", { domain }))).toContain("could not be asked");
    expect(one("SELECT verified_at FROM org_sso_domains")).toEqual({ verified_at: null });
  });
});

describe("a first sign-in", () => {
  beforeEach(async () => {
    await turnedOn();
    jar = new Map();
    person = ANN;
  });

  it("makes an account and a Member of the workspace, whatever the provider claims besides", async () => {
    person = { ...ANN, role: "owner", roles: ["owner"], groups: ["owner", "admin"] };
    expect((await through({ email: "Ann@Acme.com" })).pathname).toBe("/dashboard");
    const ann = idOf("ann@acme.com");
    expect(role(ann, 1)).toEqual({ role: "member", via_sso: 1 });
    expect(await currentUser()).toMatchObject({ id: ann, access: { only: true, proofs: [{ o: 1 }] } });
    expect(await orgs()).toEqual([1]);
    expect(await openMemberOrg(1)).not.toBeNull();
    expect(await openOwnedOrg("1")).toBeNull();
    // Again, it is the same account.
    jar = new Map();
    await through({ email: "ann@acme.com" });
    expect((await currentUser())!.id).toBe(ann);
    expect(actions().slice(-3)).toEqual(["member_joined", "sso_linked", "sign_in"]);
  });

  it("is refused for an address outside the domain, unverified or missing, and makes nothing", async () => {
    const before = one("SELECT COUNT(*) AS n FROM users");
    for (const [email, why] of [["ann@evil.com", "not in a domain"], ["ann@sub.acme.com", "not in a domain"], ["ann@acme.com.evil.com", "not in a domain"], [undefined, "did not say"]] as const) {
      person = { ...ANN, email };
      expect(error(await through({ email: "ann@acme.com" }))).toContain(why);
    }
    person = { ...ANN, email_verified: false };
    expect(error(await through({ email: "ann@acme.com" }))).toContain("not verified");
    expect(one("SELECT COUNT(*) AS n FROM users")).toEqual(before);
    expect(await currentUser()).toBeNull();
  });

  it("takes only the answer to its own question, once, at its organization's address", async () => {
    const begin = async () => {
      const to = await post(start, { email: "ann@acme.com" });
      nonce = to.searchParams.get("nonce")!;
      return to.searchParams;
    };
    let p = await begin();
    expect(p.get("code_challenge_method")).toBe("S256");
    expect(p.get("redirect_uri")).toBe("https://vx.test/api/auth/sso/callback/1");
    expect(error(await get(back, "https://vx.test/cb?code=good&state=wrong", { org: "1" }))).toContain("did not finish");
    p = await begin();
    expect(error(await get(back, `https://vx.test/cb?code=good&state=${p.get("state")}`, { org: "2" }))).toContain("did not finish");
    p = await begin();
    expect(error(await get(back, `https://vx.test/cb?code=good&state=${p.get("state")}&iss=https://evil.example.com`, { org: "1" }))).toContain("another provider");
    p = await begin();
    nonce = "someone-elses";
    expect(error(await get(back, `https://vx.test/cb?code=good&state=${p.get("state")}`, { org: "1" }))).toContain("another sign-in");
    p = await begin();
    const url = `https://vx.test/cb?code=good&state=${p.get("state")}`;
    await elsewhere(async () => expect(error(await get(back, url, { org: "1" }))).toContain("did not finish"));
    expect((await get(back, url, { org: "1" })).pathname).toBe("/dashboard");
    expect(tokenAsked.at(-1)!.get("code_verifier")).toHaveLength(43);
    expect(error(await get(back, url, { org: "1" }))).toContain("did not finish");
    // Nor one that began before the connection changed.
    jar = new Map();
    p = await begin();
    raw.exec("UPDATE org_sso SET epoch = epoch + 1");
    expect(error(await get(back, `https://vx.test/cb?code=good&state=${p.get("state")}`, { org: "1" }))).toContain("changed while");
  });

  it("starts only from Voxium's own form, for a domain with a connection", async () => {
    expect(error(await post(start, { email: "ann@acme.com" }, {}, "https://evil.example"))).toContain("did not come from Voxium");
    expect(error(await post(start, { email: "ann@else.com" }))).toContain("No organization");
    expect((await post(start, { org: "1" })).pathname).toBe("/signin");
    expect(await html(SsoPage({ searchParams: Promise.resolve({ error: "Oops" }) }))).toContain("Work email");
  });

  it("does not bring back someone an Owner removed", async () => {
    await through({ email: "ann@acme.com" });
    const ann = idOf("ann@acme.com");
    await elsewhere(async () => {
      await signInAs(owner);
      await post(membersPost, { action: "remove", user: String(ann) }, { id: "1" });
    });
    expect(await orgs()).toEqual([]);
    const again = async () => {
      jar = new Map();
      const to = await through({ email: "ann@acme.com" });
      expect(await currentUser()).toBeNull();
      expect(role(ann, 1)).toBeNull();
      return error(to);
    };
    expect(await again()).toContain("An Owner removed you");
    // Not with her own session after disconnecting, nor over a connection made anew.
    await accounts.setPassword(db, ann, PASSWORD);
    raw.exec("DELETE FROM org_sso_identities");
    await signInAs(ann);
    expect(error(await through({ org: "1" }))).toContain("An Owner removed you");
    expect(role(ann, 1)).toBeNull();
    raw.exec(`DELETE FROM user_passwords WHERE user_id = ${ann}`);
    expect(await again()).toContain("An Owner removed you");
    // An invitation does it.
    await joinWorkspace(db, 1, ann, "member");
    jar = new Map();
    expect(error(await through({ email: "ann@acme.com" }))).toBe("");
    expect(await orgs()).toEqual([1]);
  });

  it("lets someone who left by their own choice come back, and disconnecting leaves what they joined only through it", async () => {
    await through({ email: "ann@acme.com" });
    const ann = idOf("ann@acme.com");
    await accounts.setPassword(db, ann, PASSWORD);
    jar = new Map();
    await signInAs(ann);
    await post(settingsSignin, { action: "unlink_sso", org: "1" });
    expect(role(ann, 1)).toBeNull();
    expect(error(await through({ org: "1" }))).toBe("");
    expect(role(ann, 1)).toEqual({ role: "member", via_sso: 1 });
  });

  it("stops at a full workspace", async () => {
    for (let i = 0; i < 199; i++) {
      raw.exec(`INSERT INTO users (id, github_id, login) VALUES (${1000 + i}, ${-1000 - i}, 'u${i}')`);
      join(1000 + i, 1, "member");
    }
    expect(error(await through({ email: "ann@acme.com" }))).toContain("as many people");
    expect(idOf("ann@acme.com")).toBeUndefined();
  });

  it("with Google counts only for an account of the organization's Workspace", async () => {
    const { addressProblem } = await import("./sso");
    const c = { subject: "s", email: "ann@acme.com", emailOk: true, emailSaid: true, hd: null as string | null, name: null };
    const google = "https://accounts.google.com";
    expect(addressProblem(google, c, ["acme.com"])).toContain("Workspace");
    expect(addressProblem(google, { ...c, hd: "evil.com" }, ["acme.com"])).toContain("Workspace");
    expect(addressProblem(google, { ...c, hd: "acme.com" }, ["acme.com"])).toBeNull();
    expect(addressProblem(ISSUER, c, ["acme.com"])).toBeNull();
  });
});

describe("an account that exists already", () => {
  beforeEach(() => turnedOn());

  it("is never joined on its own: its holder signs in and connects it", async () => {
    const ann = await account("ann@acme.com");
    join(ann, 2, "owner");
    jar = new Map();
    person = ANN;
    const to = await through({ email: "ann@acme.com" });
    expect([to.pathname, error(to)]).toEqual(["/signin", expect.stringContaining("Sign in to it your own way")]);
    expect(jar.has("voxium_session")).toBe(false);
    expect(one("SELECT * FROM org_sso_identities WHERE user_id = ?", ann)).toBeNull();

    await post(passwordLogin, { email: "ann@acme.com", password: PASSWORD });
    expect(await html(Dashboard({ searchParams: Promise.resolve({}) }))).toContain("Connect your company account");
    const exp = (await currentUser())!.access!.exp;
    await through({ org: "1" });
    expect(role(ann, 1)).toEqual({ role: "member", via_sso: 1 });
    // Her own session, with one thing more, and no longer than it was.
    expect((await currentUser())!.access).toMatchObject({ only: false, exp });
    expect(await orgs()).toEqual([1, 2]);
  });

  it("linked, gives the provider that organization and nothing else of it", async () => {
    const ann = await account("ann@acme.com");
    join(ann, 2, "owner");
    await signInAs(ann);
    person = ANN;
    await through({ org: "1" });
    // The provider alone now signs in as her.
    jar = new Map();
    await through({ email: "ann@acme.com" });
    const me = (await currentUser())!;
    expect(me).toMatchObject({ id: ann, access: { only: true } });
    expect(await orgs()).toEqual([1]);
    expect(await openMemberOrg(2)).toBeNull();
    expect(await openOwnedOrg("2")).toBeNull();
    expect(await openSsoOrg(2)).toBeNull();
    raw.exec("INSERT INTO repos (id, org_id, github_repo_id, full_name) VALUES (5, 2, 5, 'o/r')");
    raw.exec(`INSERT INTO repo_access (user_id, repo_id, level) VALUES (${ann}, 5, 'admin')`);
    expect(await listReposForUser(db, me, 2)).toEqual([]);
    expect(await openRepo("5")).toBeNull();
    // Nor an operator of Voxium, though ADMIN_EMAILS has the address.
    expect(await currentAdmin()).toBeNull();
    const page = await html(SettingsPage({ searchParams: Promise.resolve({}) }));
    expect(page).not.toContain("Other");
    expect(page).not.toContain("New password");
  });

  it("cannot be changed by a session of the provider", async () => {
    const ann = await account("ann@acme.com", null);
    raw.exec(`INSERT INTO user_identities (provider, subject, user_id) VALUES ('google', 'g', ${ann})`);
    join(ann, 1, "member");
    await signInAs(ann);
    person = ANN;
    await through({ org: "1" });
    jar = new Map();
    await through({ email: "ann@acme.com" });
    const before = JSON.stringify(one("SELECT * FROM users WHERE id = ?", ann));
    const refused = "cannot change your Voxium account";
    expect(error(await post(settingsSignin, { action: "password", password: "a new long password" }))).toContain(refused);
    expect(error(await post(settingsSignin, { action: "unlink", provider: "google" }))).toContain(refused);
    expect(error(await post(settingsEmail, { email: "evil@evil.com" }))).toContain(refused);
    expect(error(await post(settingsNotify, { action: "save", email: "ann@acme.com" }))).toContain(refused);
    expect(error(await post(createWs, { name: "Mine" }))).toContain(refused);
    expect(error(await get(oauthStart, "https://vx.test/x?mode=link", { provider: "gitlab" }))).not.toBe("");
    // GitHub: linking would give whoever runs the provider a way in of their own.
    github = (u) => (u.endsWith("/access_token") ? json({ access_token: "t" }) : u.endsWith("/user") ? json({ id: 77, login: "evil", name: null, avatar_url: null }) : null);
    jar.set("voxium_oauth_state", "s");
    expect(error(await get(githubBack, "https://vx.test/x?code=c&state=s"))).toContain(refused);
    expect(JSON.stringify(one("SELECT * FROM users WHERE id = ?", ann))).toBe(before);
    expect(one("SELECT * FROM user_passwords WHERE user_id = ?", ann)).toBeNull();
    // An invitation to another organization waits for her own sign-in.
    const token = await accounts.issueToken(db, { purpose: "invite", email: "ann@acme.com", org_id: 2, role: "owner" });
    expect(error(await post(acceptInvite, { token }))).toContain(refused);
    expect(role(ann, 2)).toBeNull();
    // One to this organization does not.
    const here = await accounts.issueToken(db, { purpose: "invite", email: "ann@acme.com", org_id: 1, role: "team_leader" });
    expect(error(await post(acceptInvite, { token: here }))).toBe("");
    expect(role(ann, 1)).toMatchObject({ role: "team_leader" });
  });

  it("is not connected to a colleague's company account, nor to a stranger's provider", async () => {
    const ann = await account("ann@acme.com");
    join(ann, 1, "team_leader");
    await signInAs(ann);
    person = { sub: "mallory", email: "mallory@acme.com" };
    expect(error(await through({ org: "1" }))).toContain("but your company signed in mallory@acme.com");
    // Someone who is not in the organization, led to its provider.
    const victim = await account("victim@home.com");
    await signInAs(victim);
    person = { sub: "x", email: "x@acme.com" };
    expect(error(await through({ org: "1" }))).toContain("were not connected");
    expect(one("SELECT COUNT(*) AS n FROM org_sso_identities")).toEqual({ n: 1 });
  });

  it("with an address elsewhere can be connected by a member, to one company account", async () => {
    const bob = await account("bob@home.com");
    join(bob, 1, "team_leader");
    await signInAs(bob);
    person = { sub: "bob", email: "bob@acme.com" };
    expect(error(await through({ org: "1" }))).toBe("");
    expect(role(bob, 1)).toEqual({ role: "team_leader", via_sso: 0 });
    expect(one("SELECT email FROM users WHERE id = ?", bob)).toEqual({ email: "bob@home.com" });
    person = { sub: "bob2", email: "bob2@acme.com" };
    expect(error(await through({ org: "1" }))).toContain("connected to bob@acme.com");
    // And a company account signs in to one Voxium account.
    const carl = await account("carl@home.com");
    join(carl, 1, "member");
    await signInAs(carl);
    person = { sub: "bob", email: "bob@acme.com" };
    expect(error(await through({ org: "1" }))).toContain("another Voxium account");
  });

  it("that is suspended gets no session", async () => {
    jar = new Map();
    person = ANN;
    await through({ email: "ann@acme.com" });
    raw.exec("UPDATE users SET suspended_at = 'x' WHERE email = 'ann@acme.com'");
    expect(await currentUser()).toBeNull();
    jar = new Map();
    expect(error(await through({ email: "ann@acme.com" }))).toContain("suspended");
    expect(jar.has("voxium_session")).toBe(false);
  });
});

describe("a GitHub organization", () => {
  const standing: Record<string, string> = {};
  beforeEach(async () => {
    raw.exec("UPDATE orgs SET installation_id = 9, account_type = 'Organization', account_login = 'acme' WHERE id = 1");
    raw.exec(`UPDATE users SET github_id = 1, login = 'boss' WHERE id = ${owner}`);
    Object.assign(standing, { boss: "admin", dev: "member" });
    const ids: Record<string, number> = { boss: 1, dev: 2 };
    github = (u) => {
      const m = /\/orgs\/acme\/memberships\/(\w+)$/.exec(u);
      return m && standing[m[1]] ? json({ state: "active", role: standing[m[1]], user: { id: ids[m[1]] } }) : null;
    };
    await turnedOn();
  });

  it("takes nobody in by the provider's word: they sign in with GitHub, then connect", async () => {
    jar = new Map();
    person = { sub: "dev", email: "dev@acme.com" };
    const to = await through({ email: "dev@acme.com" });
    expect([to.pathname, error(to)]).toEqual(["/signin", expect.stringContaining("Sign in with GitHub")]);
    expect(idOf("dev@acme.com")).toBeUndefined();
    raw.exec("INSERT INTO users (id, github_id, login) VALUES (50, 2, 'dev')");
    join(50, 1, "member");
    await signInAs(50);
    expect(error(await through({ org: "1" }))).toBe("");
    expect(role(50, 1)).toEqual({ role: "member", via_sso: 0 });
    // From then on the provider signs them in, and GitHub still says what they are.
    jar = new Map();
    await through({ email: "dev@acme.com" });
    expect((await openMemberOrg(1))!.role).toBe("member");
    delete standing.dev;
    expect(await openMemberOrg(1)).toBeNull();
  });

  it("lets only someone GitHub confirms as its Owner set it up or recover it", async () => {
    await act("require");
    standing.boss = "member";
    await signInAs(owner);
    expect(await openSsoOrg(1)).toBeNull();
    expect(error(await act("stop_requiring"))).toContain("Only an Owner");
    expect(one("SELECT required FROM org_sso")).toEqual({ required: 1 });
  });
});

describe("requiring it", () => {
  beforeEach(() => turnedOn());

  it("waits until this Owner signed in through it in this session", async () => {
    await signInAs(owner);
    expect(error(await act("require"))).toContain("Sign in through your provider yourself first");
    person = OWNER;
    await through({ org: "1" });
    expect(error(await act("require"))).toBe("");
    expect(one("SELECT required FROM org_sso")).toEqual({ required: 1 });
  });

  it("is not for a connection that is off", async () => {
    await act("disable");
    expect(error(await act("require"))).toContain("Turn single sign-on on first");
    expect(() => raw.exec("UPDATE org_sso SET required = 1")).toThrow(/CHECK/);
  });

  it("shuts the organization to other ways of signing in, and only that organization", async () => {
    const ann = await account("ann@acme.com");
    join(ann, 1, "team_leader");
    join(ann, 2, "member");
    raw.exec("INSERT INTO repos (id, org_id, github_repo_id, full_name) VALUES (5, 1, 5, 'o/r')");
    raw.exec(`INSERT INTO repo_access (user_id, repo_id, level) VALUES (${ann}, 5, 'admin')`);
    await act("require");

    jar = new Map();
    expect((await post(passwordLogin, { email: "ann@acme.com", password: PASSWORD })).pathname).toBe("/dashboard");
    expect(await orgs()).toEqual([2]);
    expect(await openMemberOrg(1)).toBeNull();
    expect(await openRepo("5")).toBeNull();
    expect(await listReposForUser(db, (await currentUser())!, 1)).toEqual([]);
    expect(await openMemberOrg(2)).not.toBeNull();
    const dash = await html(Dashboard({ searchParams: Promise.resolve({}) }));
    expect(dash).toContain("opens only after its own sign-in");
    expect(dash).not.toContain("Does it not work?");

    person = ANN;
    await through({ org: "1" });
    expect(await orgs()).toEqual([1, 2]);
    expect((await openMemberOrg(1))!.role).toBe("team_leader");
  });

  it("opens to a session from before that went through it, and not to one that did not", async () => {
    const without = new Map<string, string>();
    await elsewhere(async () => void (await post(passwordLogin, { email: "owner@acme.com", password: PASSWORD })), without);
    await act("require");
    expect(await openOwnedOrg("1")).not.toBeNull();
    await elsewhere(async () => expect(await openOwnedOrg("1")).toBeNull(), without);
  });

  it("leaves the organization out of the weekly email, except to its own domain", async () => {
    await act("require");
    const ids = async (email: string) => (await listOrgsForUser(db, { id: owner, access: await mailAccess(db, email) })).map((o) => o.id);
    expect(await ids("owner@home.com")).toEqual([]);
    expect(await ids("owner@acme.com")).toEqual([1]);
  });
});

describe("an Owner's way back in", () => {
  beforeEach(async () => {
    await turnedOn();
    await act("require");
    providerDown = true;
    jar = new Map();
    await post(passwordLogin, { email: "owner@acme.com", password: PASSWORD });
  });

  it("is to stop requiring it, which every Owner hears of", async () => {
    const second = await account("second@acme.com");
    join(second, 1, "owner");
    expect(error(await through({ org: "1" }))).toContain("could not be reached");
    expect(await openOwnedOrg("1")).toBeNull();
    expect(await html(Dashboard({ searchParams: Promise.resolve({}) }))).toContain("Does it not work?");
    expect(await html(OrgSsoPage({ params: Promise.resolve({ id: "1" }), searchParams: Promise.resolve({}) }))).toContain("Stop requiring single sign-on");
    expect(error(await act("stop_requiring"))).toBe("");
    expect(await openOwnedOrg("1")).not.toBeNull();
    expect(actions().at(-1)).toBe("sso_recovered");
    expect(mail.map((m) => m.to).sort()).toEqual(["owner@acme.com", "second@acme.com"]);
  });

  it("is nothing more than that, and for nobody else", async () => {
    for (const action of ["save", "remove", "disable", "enable", "require", "add_domain", "remove_domain"]) expect(error(await act(action, { ...SAVE, domain: "x.com" })), action).toContain("requires its single sign-on");
    const lead = await account("lead@acme.com");
    join(lead, 1, "team_leader");
    await signInAs(lead);
    expect(error(await act("stop_requiring"))).toContain("Only an Owner");
    expect(one("SELECT enabled, required FROM org_sso")).toEqual({ enabled: 1, required: 1 });
  });

  it("is not open to a session of the provider", async () => {
    providerDown = false;
    jar = new Map();
    person = OWNER;
    await through({ email: "owner@acme.com" });
    expect((await currentUser())!.access!.only).toBe(true);
    expect(await openOwnedOrg("1")).not.toBeNull();
    for (const action of ["stop_requiring", "save", "remove"]) expect(error(await act(action, SAVE))).toContain("Only an Owner, signed in with their own");
    expect(await html(OrgSsoPage({ params: Promise.resolve({ id: "1" }), searchParams: Promise.resolve({}) }))).toContain("signed in with your company");
  });
});

describe("taking it away", () => {
  const annElsewhere = new Map<string, string>();
  const leadElsewhere = new Map<string, string>();
  beforeEach(async () => {
    await turnedOn();
    await act("require");
    for (const [cookies, p] of [[annElsewhere, ANN], [leadElsewhere, { sub: "lead", email: "lead@acme.com" }]] as const) {
      cookies.clear();
      person = p;
      await elsewhere(async () => void (await through({ email: p.email })), cookies);
    }
    await post(membersPost, { action: "role", user: String(idOf("lead@acme.com")), role: "team_leader" }, { id: "1" });
  });
  const gone = async () => {
    for (const c of [annElsewhere, leadElsewhere]) await elsewhere(async () => expect(await currentUser()).toBeNull(), c);
    expect(one("SELECT required FROM org_sso")?.required ?? 0).toBe(0);
    expect(await openOwnedOrg("1")).not.toBeNull();
  };

  it("by removing the connection ends its sessions and links, and the memberships that were only its own", async () => {
    await elsewhere(async () => expect(await orgs()).toEqual([1]), annElsewhere);
    expect(error(await act("remove"))).toBe("");
    await gone();
    expect(role(idOf("ann@acme.com"), 1)).toBeNull();
    expect(role(idOf("lead@acme.com"), 1)).toMatchObject({ role: "team_leader" });
    expect(one("SELECT * FROM org_sso_identities")).toBeNull();
    jar = new Map();
    expect(error(await through({ email: "ann@acme.com" }))).toContain("No organization");
    // Set up again, an account that was only ever this organization's is connected again.
    await turnedOn();
    jar = new Map();
    person = ANN;
    expect(error(await through({ email: "ann@acme.com" }))).toBe("");
    expect(role(idOf("ann@acme.com"), 1)).toEqual({ role: "member", via_sso: 1 });
  });

  it("does not connect such an account again once it has a way in of its own, or a place elsewhere", async () => {
    await act("remove");
    const ann = idOf("ann@acme.com");
    join(ann, 2, "member");
    await accounts.setPassword(db, idOf("lead@acme.com"), PASSWORD);
    await turnedOn();
    for (const p of [ANN, { sub: "lead", email: "lead@acme.com" }]) {
      jar = new Map();
      person = p;
      expect(error(await through({ email: p.email }))).toContain("already uses");
    }
  });

  it("by removing the last domain turns it off, with the same end", async () => {
    expect(error(await act("remove_domain", { domain: String(one("SELECT id FROM org_sso_domains")!.id) }))).toBe("");
    await gone();
    expect(one("SELECT enabled FROM org_sso")).toEqual({ enabled: 0 });
    expect(role(idOf("ann@acme.com"), 1)).toBeNull();
    expect(one("SELECT * FROM org_sso_identities")).toBeNull();
  });

  it("by removing one domain of two ends what was that domain's", async () => {
    await proveDomain("acme.io");
    person = { sub: "io", email: "io@acme.io" };
    const io = new Map<string, string>();
    await elsewhere(async () => void (await through({ email: "io@acme.io" })), io);
    await act("remove_domain", { domain: String(one("SELECT id FROM org_sso_domains WHERE domain = 'acme.io'")!.id) });
    expect(one("SELECT enabled, required FROM org_sso")).toEqual({ enabled: 1, required: 1 });
    expect(role(idOf("io@acme.io"), 1)).toBeNull();
    expect(role(idOf("ann@acme.com"), 1)).toMatchObject({ role: "member" });
    await elsewhere(async () => expect(await currentUser()).toBeNull(), io);
    // Those who stay sign in once more.
    await elsewhere(async () => {
      expect(await currentUser()).toBeNull();
      person = ANN;
      expect(error(await through({ email: "ann@acme.com" }))).toBe("");
      expect(await orgs()).toEqual([1]);
    }, annElsewhere);
  });

  it("by turning it off ends its sessions, and keeps who is who", async () => {
    await act("disable");
    await gone();
    expect(role(idOf("ann@acme.com"), 1)).toMatchObject({ role: "member" });
    expect(error(await act("enable"))).toBe("");
    await elsewhere(async () => expect(await currentUser()).toBeNull(), annElsewhere);
  });

  it("by disconnecting one's own account ends that proof", async () => {
    expect((await currentUser())!.access!.proofs).toHaveLength(1);
    await post(settingsSignin, { action: "unlink_sso", org: "1" });
    expect((await currentUser())!.access!.proofs).toHaveLength(0);
    expect(actions().at(-1)).toBe("sso_unlinked");
  });
});

describe("a session", () => {
  it("cannot claim a proof it does not have: it is signed, and checked against the connection as it is", async () => {
    await turnedOn();
    await act("require");
    const u = (await getUser(db, owner))!;
    const s = one("SELECT id, epoch FROM org_sso") as { id: number; epoch: number };
    const x = Math.floor(Date.now() / 1000) + 100;
    const with_ = async (p: object) => {
      jar.set("voxium_session", await createSessionToken("session-secret", { uid: owner, login: u.login, sv: u.session_version, sso: [{ o: 1, c: s.id, e: s.epoch, x, ...p }] }));
      return (await openOwnedOrg("1")) !== null;
    };
    expect(await with_({})).toBe(true);
    for (const p of [{ e: s.epoch - 1 }, { c: s.id + 1 }, { x: x - 200 }, { o: 2 }]) expect(await with_(p), JSON.stringify(p)).toBe(false);
    raw.exec("DELETE FROM org_sso_identities");
    expect(await with_({})).toBe(false);
    const [body, sig] = jar.get("voxium_session")!.split(".");
    jar.set("voxium_session", `${b64urlEncode(atob(body.replace(/-/g, "+").replace(/_/g, "/")).replace('"uid"', '"uid"'))}x.${sig}`);
    expect(await currentUser()).toBeNull();
  });

  it("that only gained something ends no later than before", async () => {
    const soon = Math.floor(Date.now() / 1000) + 60;
    const { readSessionToken } = await import("./session");
    expect((await readSessionToken("s", await createSessionToken("s", { uid: 1, login: "a", exp: soon })))!.exp).toBe(soon);
    expect((await readSessionToken("s", await createSessionToken("s", { uid: 1, login: "a", exp: soon * 2 })))!.exp).toBeLessThan(soon * 2);
  });
});
