import { createAccount, getUserByEmail, passwordHash, signInMethods } from "./accounts";
import { b64urlEncode, safeEqual } from "./crypto";
import type { D1Database } from "./d1";
import type { Env } from "./env";
import { openText } from "./notify";
import { discover, exchange, isGoogle, OidcError, type IdClaims } from "./oidc";
import { sessionMaxAge } from "./session";
import { personal, type SessionAccess, type SsoProof } from "./session-access";
import { identityOf, joinBySso, linkSso, ssoUser, touchSso, verifiedDomains, type SsoRow } from "./sso-store";
import { activeRole, audit, type OrgRow, type UserRow } from "./store";
import { MAX_MEMBERS, wasRemoved } from "./workspaces";

/**
 * Signing in through an organization's own provider. Whoever runs the provider decides what it says, so it is believed
 * about one thing: who someone with an address in a domain the organization proved is, to that organization. It makes
 * new accounts, never joins one that exists unless its holder, signed in their own way, asks for it, and the sessions it
 * makes open that organization alone (session-access.ts).
 */

export const SSO_COOKIE = "voxium_sso";
export const SSO_PATH = "/api/auth/sso";
/** Remembers, for someone who must first sign in their own way, which organization they were connecting to. */
export const SSO_NEXT = "voxium_sso_next";

export const ssoCallback = (env: Pick<Env, "APP_URL">, orgId: number) => `${env.APP_URL}${SSO_PATH}/callback/${orgId}`;

const random = (bytes: number) => b64urlEncode(crypto.getRandomValues(new Uint8Array(bytes)));
const COOKIE = /^(\d{1,12})\.(\d{1,12})\.(\d{1,9})\.(\d{1,12})\.([A-Za-z0-9_-]{32})\.([A-Za-z0-9_-]{32})\.([A-Za-z0-9_-]{43})$/;

/** A sign-in on its way: with which connection, as it was, and for whom when they were signed in already (0: nobody). */
export interface Attempt {
  org: number;
  sso: number;
  epoch: number;
  uid: number;
  state: string;
  nonce: string;
  verifier: string;
}

/** Where to send the browser, and the cookie that remembers this attempt. Reads the provider's addresses first. */
export async function startSso(env: Env, conn: SsoRow, uid: number, hint: string | null): Promise<{ url: string; cookie: string }> {
  const d = await discover(conn.issuer);
  const a: Attempt = { org: conn.org_id, sso: conn.id, epoch: conn.epoch, uid, state: random(24), nonce: random(24), verifier: random(32) };
  const url = new URL(d.authorize);
  const challenge = b64urlEncode(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(a.verifier))));
  const params = {
    client_id: conn.client_id,
    redirect_uri: ssoCallback(env, conn.org_id),
    response_type: "code",
    scope: "openid email profile",
    state: a.state,
    nonce: a.nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    ...(hint ? { login_hint: hint } : {}),
  };
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return { url: url.toString(), cookie: [a.org, a.sso, a.epoch, a.uid, a.state, a.nonce, a.verifier].join(".") };
}

/** The attempt the cookie remembers, when the answer is for it: this organization's address, and the same state. */
export function readAttempt(cookie: string | undefined, orgId: number, state: string | null): Attempt | null {
  const m = COOKIE.exec(cookie ?? "");
  if (!m || Number(m[1]) !== orgId || !state || !safeEqual(m[5], state)) return null;
  return { org: Number(m[1]), sso: Number(m[2]), epoch: Number(m[3]), uid: Number(m[4]), state: m[5], nonce: m[6], verifier: m[7] };
}

/** Whether a connection is still the one an attempt started with. */
export const sameConnection = (conn: SsoRow | null, a: Attempt): conn is SsoRow => !!conn && conn.id === a.sso && conn.epoch === a.epoch;

/** Trade the provider's code for who signed in, every check made. Throws OidcError with what to tell the person. */
export async function confirmSso(env: Env, conn: SsoRow, a: Attempt, code: string, iss: string | null): Promise<IdClaims> {
  const secret = await openText(env.SESSION_SECRET, conn.secret_enc, "oidc");
  if (!secret) throw new OidcError("Voxium can no longer read the provider's client secret. An Owner can set it again.");
  const d = await discover(conn.issuer);
  if (d.issuer !== conn.issuer || (iss !== null && iss !== conn.issuer)) throw new OidcError("The answer came from another provider.");
  const claims = await exchange(d, { id: conn.client_id, secret }, { code, verifier: a.verifier, nonce: a.nonce, redirectUri: ssoCallback(env, conn.org_id) });
  const problem = addressProblem(conn.issuer, claims, await verifiedDomains(env.DB, conn.org_id));
  if (problem) throw new OidcError(problem);
  return claims;
}

const domainOf = (email: string) => email.slice(email.lastIndexOf("@") + 1);

/** Why the address a provider gave will not do, or null: it must be verified, as far as it says, and in a proved domain. */
export function addressProblem(issuer: string, claims: IdClaims, domains: string[]): string | null {
  if (!claims.email) return "The provider did not say your email address. An Owner must let it send the email claim.";
  if (!claims.emailOk) return `The provider says ${claims.email} is not verified.`;
  if (!domains.includes(domainOf(claims.email))) return `${claims.email} is not in a domain this organization proved is its own.`;
  // Anyone can make a Google account with an address they could once read. Only a Workspace's own accounts count.
  if (isGoogle(issuer) && (!claims.hd || !domains.includes(claims.hd))) return `${claims.email} is not an account of this organization's Google Workspace.`;
  return null;
}

/**
 * Whether an account is nothing but this organization's: no way to sign in of its own, and no place anywhere else. The
 * provider then gains nothing by being linked to it again, as after its connection was set up anew.
 */
async function onlyOurs(db: D1Database, user: UserRow, orgId: number): Promise<boolean> {
  if (user.email_verified !== 1 || (await signInMethods(db, user)).length || (await passwordHash(db, user.id))) return false;
  return (await db.prepare("SELECT 1 AS x FROM memberships WHERE user_id = ? AND org_id != ? LIMIT 1").bind(user.id, orgId).first()) === null;
}

/**
 * Why someone signed in their own way may not connect this company account to theirs, or null. The addresses match, or
 * the account is in the organization already and has no other address in its domains, which would be a colleague's.
 */
async function linkProblem(db: D1Database, me: UserRow, email: string, org: OrgRow): Promise<string | null> {
  const own = me.email_verified === 1 && me.email ? me.email : null;
  if (own === email) return null;
  if (own && (await verifiedDomains(db, org.id)).includes(domainOf(own))) return `Your Voxium account is ${own}, but your company signed in ${email}. Sign in to your company as ${own}.`;
  if (await activeRole(db, me.id, org.id)) return null;
  return `Your Voxium account is not in ${org.account_login}, and its address is not ${email}, so the two were not connected.`;
}

export type Outcome =
  | { ok: true; user: UserRow; access: SessionAccess; created: boolean }
  /** `first`: they must sign in their own way first, and then connect. */
  | { ok: false; error: string; first?: boolean };

/**
 * Who the sign-in is in Voxium, once the provider's answer holds. Someone linked is their account. Signed in already
 * (me), the two are linked when linkProblem allows. Otherwise a new account is made, as a Member of a workspace; in a
 * GitHub organization nobody is anyone until GitHub says so, so they sign in with GitHub first.
 */
export async function settleSso(env: Env, org: OrgRow, conn: SsoRow, claims: IdClaims, me: UserRow | null, now = Date.now()): Promise<Outcome> {
  const db = env.DB;
  const email = claims.email!;
  const workspace = org.account_type === "Workspace";
  const until = Math.floor(now / 1000) + sessionMaxAge;
  const proof: SsoProof = { o: org.id, c: conn.id, e: conn.epoch, x: until };
  const done = (user: UserRow, created = false): Outcome => {
    const others = (me?.access?.proofs ?? []).filter((p) => p.o !== org.id);
    // Added to a session, it makes the session no longer; alone, it is all there is to it.
    return { ok: true, user, created, access: { only: me ? !!me.access?.only : true, proofs: [...others, proof], exp: me?.access?.exp ?? until } };
  };
  const link = async (user: UserRow, how: string): Promise<boolean> => {
    if (!(await linkSso(db, { sso_id: conn.id, subject: claims.subject, user_id: user.id, email }))) return false;
    if (workspace && (await joinBySso(db, org.id, user.id, MAX_MEMBERS))) await audit(db, org.id, user.id, "member_joined", "member, by single sign-on");
    await audit(db, org.id, user.id, "sso_linked", `${email} ${how}`);
    return true;
  };

  // Someone an Owner removed stays out, whatever the provider still says of them, until they are invited again.
  const out = async (user: UserRow) => workspace && (await wasRemoved(db, org.id, user.id));
  const removed: Outcome = { ok: false, error: `An Owner removed you from ${org.account_login}. Ask for an invitation to come back.` };

  const known = await ssoUser(db, conn.id, claims.subject);
  if (known) {
    if (me && me.id !== known.id) return { ok: false, error: `${email} signs in to another Voxium account. Sign out first to use it.` };
    if (await out(known)) return removed;
    await touchSso(db, conn.id, claims.subject, email);
    await audit(db, org.id, known.id, "sign_in", "single sign-on");
    return done(known);
  }

  if (me) {
    if (!personal(me)) return { ok: false, error: "Sign in to your Voxium account your own way first, then connect your company account." };
    const other = await identityOf(db, conn.id, me.id);
    if (other) return { ok: false, error: `Your Voxium account is connected to ${other.email} at ${org.account_login}. Disconnect it in your settings first.` };
    const problem = await linkProblem(db, me, email, org);
    if (problem) return { ok: false, error: problem };
    if (await out(me)) return removed;
    return (await link(me, "connected to an existing account")) ? done(me) : { ok: false, error: "The accounts could not be connected. Try again." };
  }

  const same = await getUserByEmail(db, email);
  if (same) {
    if (await out(same)) return removed;
    if (await onlyOurs(db, same, org.id)) return (await link(same, "connected again")) ? done(same) : { ok: false, error: "The accounts could not be connected. Try again." };
    return { ok: false, first: true, error: `A Voxium account already uses ${email}. Sign in to it your own way, or reset its password, and then connect your company account.` };
  }
  if (!workspace) return { ok: false, first: true, error: `${org.account_login} takes its people and their roles from GitHub. Sign in with GitHub, and then connect your company account once.` };
  if (!(await roomIn(db, org.id))) return { ok: false, error: `${org.account_login} has as many people as a workspace can have.` };
  // The organization proved the domain, so its word is good for an address in it. Nothing else of the account exists yet.
  const user = await createAccount(db, { email, verified: true, login: email, name: claims.name });
  if (!user || !(await link(user, "made a new account"))) return { ok: false, error: "The account could not be made. Try again." };
  return done(user, true);
}

const roomIn = async (db: D1Database, orgId: number) =>
  ((await db.prepare("SELECT COUNT(*) AS n FROM memberships WHERE org_id = ? AND state = 'active'").bind(orgId).first<{ n: number }>())?.n ?? 0) < MAX_MEMBERS;

// ---- Domains, proved by DNS ----

/** A domain as Owners type it, lower case, or null: a host name of at least two parts. */
export function companyDomain(input: string): string | null {
  const d = input.trim().toLowerCase().replace(/^@/, "").replace(/\.$/, "");
  return d.length <= 200 && /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(d) ? d : null;
}

export const recordName = (domain: string) => `_voxium.${domain}`;
export const recordValue = (token: string) => `voxium-verification=${token}`;

/** Whether the domain's DNS holds the record Voxium asked for, as Cloudflare's resolver sees it. Null when it cannot say. */
export async function dnsProves(domain: string, token: string): Promise<boolean | null> {
  const name = recordName(domain);
  try {
    const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=TXT`, {
      headers: { accept: "application/dns-json" },
      redirect: "manual",
      signal: AbortSignal.timeout(8_000),
    });
    if (res.status !== 200) return null;
    const body = (await res.json()) as { Status?: number; Answer?: Array<{ name?: string; type?: number; data?: string }> };
    // 3 is "no such name". Anything else is a resolver that could not find out.
    if (body.Status !== 0) return body.Status === 3 ? false : null;
    // Only a record of that very name: behind an alias, it would be another domain's.
    return (body.Answer ?? []).some(
      (a) =>
        a.type === 16 &&
        (a.name ?? "").replace(/\.$/, "").toLowerCase() === name &&
        [...(a.data ?? "").matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]).join("") === recordValue(token),
    );
  } catch (err) {
    console.error("domain check failed", domain, (err as Error).message);
    return null;
  }
}
