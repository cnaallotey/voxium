import { b64urlDecode, b64urlEncode, safeEqual } from "./crypto";
import type { D1Database } from "./d1";
import type { UserRow } from "./store";

/**
 * Accounts of their own: an email address and a password, and GitHub, GitLab and Google to sign in with. Passwords are
 * hashed with PBKDF2-SHA256 with a random salt, at 100,000 rounds: the most Cloudflare Workers allow, and fewer than the
 * 600,000 OWASP advises for PBKDF2-SHA256. Each hash keeps its own rounds, so hashes made with more (on a runtime that
 * allows them) are still checked with theirs. Links sent by email are random,
 * stored as hashes, run out and work once. Nothing here is linked by an email address alone: a sign-in through another
 * provider joins an account only when someone signed in to it links it, so an address cannot take an account over.
 */

/** The most PBKDF2 iterations Cloudflare's hosted Workers accept; deriveBits fails above it there. */
export const PBKDF2_ROUNDS = 100_000;
export const MIN_PASSWORD = 10;
export const MAX_PASSWORD = 200;
const VERIFY_HOURS = 24;
const RESET_MINUTES = 60;
const INVITE_DAYS = 7;

export const EMAIL_RE = /^[^\s@<>()",;:]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
export const normalEmail = (s: string) => s.trim().toLowerCase();
export const isEmail = (s: string) => s.length <= 254 && EMAIL_RE.test(s);

const enc = new TextEncoder();

async function pbkdf2(password: string, salt: Uint8Array, rounds: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", enc.encode(password.normalize("NFKC")), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations: rounds }, key, 256));
}

let rounds = PBKDF2_ROUNDS;
/** Fewer rounds, for tests only: a real hash takes about half a second of CPU. */
export const setRoundsForTests = (n: number) => void (rounds = n);

/** "pbkdf2-sha256$<rounds>$<salt>$<hash>", so that the rounds can be raised later without breaking old hashes. */
export async function hashPassword(password: string, r = rounds): Promise<string> {
  const rounds = r;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2-sha256$${rounds}$${b64urlEncode(salt)}$${b64urlEncode(await pbkdf2(password, salt, rounds))}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, r, salt, hash] = stored.split("$");
  const rounds = Number(r);
  if (scheme !== "pbkdf2-sha256" || !Number.isInteger(rounds) || rounds < 1 || rounds > 10_000_000 || !salt || !hash) return false;
  try {
    return safeEqual(b64urlEncode(await pbkdf2(password, b64urlDecode(salt), rounds)), hash);
  } catch (err) {
    // A runtime that refuses that many rounds (hosted Workers, above 100,000): the password cannot be checked, so it does
    // not match, and a reset sets a hash it can check.
    console.error("password hash could not be checked", rounds, (err as Error).message);
    return false;
  }
}

/** Why a password will not do, or null. Length is what matters; no rules about kinds of characters. */
export function passwordProblem(password: string, email?: string | null): string | null {
  if (password.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (password.length > MAX_PASSWORD) return `Use at most ${MAX_PASSWORD} characters.`;
  if (new Set(password).size < 4) return "Use a password with more different characters.";
  if (email && password.toLowerCase().includes(email.split("@")[0].toLowerCase()) && email.split("@")[0].length >= 4) return "Do not use your email address in your password.";
  return null;
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
export const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const sqlTime = (d: Date) => d.toISOString().replace("T", " ").slice(0, 19);

// ---- Rate limits ----

/** Count an attempt under a key, and say whether it is within the limit of that many in the window. */
export async function withinLimit(db: D1Database, key: string, max: number, minutes: number): Promise<boolean> {
  const k = await sha256(key);
  const row = await db
    .prepare(
      `INSERT INTO auth_attempts (key) SELECT ? WHERE (SELECT COUNT(*) FROM auth_attempts WHERE key = ? AND created_at > datetime('now', ?)) < ? RETURNING key`,
    )
    .bind(k, k, `-${minutes} minutes`, max)
    .first();
  return row !== null;
}

// ---- Links sent by email ----

export type TokenPurpose = "verify" | "reset" | "invite";
/** What a verification link is for: confirming the address an account signed up with, or changing an account's address. */
export type VerifyKind = "signup" | "change";

export async function issueToken(
  db: D1Database,
  t: {
    purpose: TokenPurpose;
    email: string;
    user_id?: number | null;
    org_id?: number | null;
    role?: string | null;
    created_by?: number | null;
    kind?: VerifyKind | null;
    password_hash?: string | null;
    browser_hash?: string | null;
  },
  now = new Date(),
): Promise<string> {
  const token = b64urlEncode(crypto.getRandomValues(new Uint8Array(32)));
  const ms = t.purpose === "verify" ? VERIFY_HOURS * 3_600_000 : t.purpose === "reset" ? RESET_MINUTES * 60_000 : INVITE_DAYS * 86_400_000;
  // A new link of the same kind replaces the ones before it.
  if (t.purpose !== "invite" && t.user_id) await db.prepare("UPDATE email_tokens SET used_at = datetime('now') WHERE user_id = ? AND purpose = ? AND used_at IS NULL").bind(t.user_id, t.purpose).run();
  await db
    .prepare(
      `INSERT INTO email_tokens (token_hash, purpose, user_id, org_id, email, role, created_by, expires_at, kind, password_hash, browser_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      await sha256(token),
      t.purpose,
      t.user_id ?? null,
      t.org_id ?? null,
      t.email,
      t.role ?? null,
      t.created_by ?? null,
      sqlTime(new Date(now.getTime() + ms)),
      t.kind ?? null,
      t.password_hash ?? null,
      t.browser_hash ?? null,
    )
    .run();
  return token;
}

export interface EmailToken {
  purpose: TokenPurpose;
  user_id: number | null;
  org_id: number | null;
  email: string;
  role: string | null;
  kind: VerifyKind | null;
  /** A sign-up link: the hash of the password chosen with it, put in place when it is used. */
  password_hash: string | null;
  /** A sign-up link: the hash of the value kept in the browser that asked for it. */
  browser_hash: string | null;
}

const TOKEN_COLUMNS = "purpose, user_id, org_id, email, role, kind, password_hash, browser_hash";

/** Take a link: it works once, and only before it runs out. Null otherwise. */
export async function useToken(db: D1Database, token: string, purpose: TokenPurpose, now = new Date()): Promise<EmailToken | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return db
    .prepare(
      `UPDATE email_tokens SET used_at = ? WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > ?
       RETURNING ${TOKEN_COLUMNS}`,
    )
    .bind(sqlTime(now), await sha256(token), purpose, sqlTime(now))
    .first<EmailToken>();
}

/** A link's details without using it, to show what it is for. */
export async function peekToken(db: D1Database, token: string, purpose: TokenPurpose, now = new Date()): Promise<EmailToken | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return db
    .prepare(`SELECT ${TOKEN_COLUMNS} FROM email_tokens WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > ?`)
    .bind(await sha256(token), purpose, sqlTime(now))
    .first<EmailToken>();
}

// ---- Users ----

/** A github_id for someone without GitHub: negative, which no GitHub account has. */
const noGithubId = () => -(Math.floor(Math.random() * 2 ** 46) + 1);

/**
 * A new account, signed up with an email address or another provider. Its login is the address, or the provider's
 * name for it with the provider in front: never something GitHub could take for one of its logins.
 */
export async function createAccount(db: D1Database, a: { email: string | null; verified: boolean; login: string; name: string | null; avatar_url?: string | null }): Promise<UserRow | null> {
  for (let i = 0; i < 3; i++) {
    const row = await db
      .prepare(
        `INSERT INTO users (github_id, login, name, avatar_url, email, email_verified) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT DO NOTHING RETURNING *`,
      )
      .bind(noGithubId(), a.login, a.name, a.avatar_url ?? null, a.email, a.verified ? 1 : 0)
      .first<UserRow>();
    if (row) return row;
    // Taken: the address (then give up), or by chance the made-up id (then try another).
    if (a.email && (await getUserByEmail(db, a.email))) return null;
  }
  return null;
}

export const getUserByEmail = (db: D1Database, email: string) => db.prepare("SELECT * FROM users WHERE email = ?").bind(normalEmail(email)).first<UserRow>();
export const hasGithub = (u: Pick<UserRow, "github_id">) => u.github_id > 0;

export async function setPassword(db: D1Database, userId: number, password: string): Promise<void> {
  await setPasswordHash(db, userId, await hashPassword(password));
}

/** Links to set a new password that have not been used stop working: after a new password, or a new address. */
export const cancelResets = (db: D1Database, userId: number) =>
  db.prepare("UPDATE email_tokens SET used_at = datetime('now') WHERE user_id = ? AND purpose = 'reset' AND used_at IS NULL").bind(userId).run();

/** Put a hashed password in place: every session made before, and every reset link sent before, stops working. */
export async function setPasswordHash(db: D1Database, userId: number, hash: string): Promise<void> {
  await db
    .prepare("INSERT INTO user_passwords (user_id, hash) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET hash = excluded.hash, updated_at = datetime('now')")
    .bind(userId, hash)
    .run();
  // Every session made before stops working.
  await db.prepare("UPDATE users SET session_version = session_version + 1 WHERE id = ?").bind(userId).run();
  await cancelResets(db, userId);
}

export async function passwordHash(db: D1Database, userId: number): Promise<string | null> {
  return (await db.prepare("SELECT hash FROM user_passwords WHERE user_id = ?").bind(userId).first<{ hash: string }>())?.hash ?? null;
}

/** Mark an address verified as the account's. A changed address cancels the reset links sent to the one before. */
export async function markVerified(db: D1Database, userId: number, email: string): Promise<void> {
  const before = await db.prepare("SELECT email FROM users WHERE id = ?").bind(userId).first<{ email: string | null }>();
  await db.prepare("UPDATE users SET email_verified = 1, email = ? WHERE id = ?").bind(normalEmail(email), userId).run();
  if (before?.email !== normalEmail(email)) await cancelResets(db, userId);
}

export type Provider = "gitlab" | "google";

export const identityUser = (db: D1Database, provider: Provider, subject: string) =>
  db.prepare("SELECT u.* FROM user_identities i JOIN users u ON u.id = i.user_id WHERE i.provider = ? AND i.subject = ?").bind(provider, subject).first<UserRow>();

export async function linkIdentity(db: D1Database, userId: number, provider: Provider, subject: string, email: string | null): Promise<boolean> {
  const row = await db
    .prepare("INSERT INTO user_identities (provider, subject, user_id, email) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING user_id")
    .bind(provider, subject, userId, email)
    .first();
  return row !== null;
}

export async function listIdentities(db: D1Database, userId: number): Promise<Array<{ provider: Provider; email: string | null }>> {
  return (await db.prepare("SELECT provider, email FROM user_identities WHERE user_id = ? ORDER BY provider").bind(userId).all<{ provider: Provider; email: string | null }>()).results;
}

export const unlinkIdentity = (db: D1Database, userId: number, provider: Provider) =>
  db.prepare("DELETE FROM user_identities WHERE user_id = ? AND provider = ?").bind(userId, provider).run();

/** The ways an account can sign in, so that the last one is never taken away. */
export async function signInMethods(db: D1Database, user: UserRow): Promise<string[]> {
  const out: string[] = [];
  if (hasGithub(user)) out.push("github");
  if ((await passwordHash(db, user.id)) && user.email_verified === 1) out.push("password");
  for (const i of await listIdentities(db, user.id)) out.push(i.provider);
  return out;
}

/**
 * Attach GitHub to an account: its real id and login, in one conditional update. "linked" when done (or it was this
 * GitHub account already), "swap" when the account has another GitHub account linked, which is never replaced, and
 * "taken" when this GitHub account belongs to another Voxium account.
 */
export async function linkGithub(
  db: D1Database,
  userId: number,
  gh: { id: number; login: string; name: string | null; avatar_url: string | null },
): Promise<"linked" | "swap" | "taken"> {
  if (!Number.isInteger(gh.id) || gh.id <= 0) return "taken";
  try {
    const row = await db
      .prepare(
        `UPDATE users SET github_id = ?, login = ?, name = COALESCE(name, ?), avatar_url = COALESCE(avatar_url, ?)
         WHERE id = ? AND (github_id <= 0 OR github_id = ?) RETURNING id`,
      )
      .bind(gh.id, gh.login, gh.name, gh.avatar_url, userId, gh.id)
      .first<{ id: number }>();
    return row ? "linked" : "swap";
  } catch (err) {
    if (/UNIQUE constraint failed/i.test(String((err as Error)?.message ?? err))) return "taken";
    throw err;
  }
}

/** A name for someone that is safe to show outside Voxium: never an email address, at most the part before the @. */
export function publicName(u: { login: string; name?: string | null }): string {
  if (!u.login.includes("@")) return u.login;
  const name = u.name?.trim();
  return name && !name.includes("@") ? name : u.login.split("@")[0];
}
