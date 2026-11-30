import { NextResponse, type NextRequest } from "next/server";
import type { Env } from "./env";
import { issueToken, sha256 } from "./accounts";
import { b64urlEncode, safeEqual } from "./crypto";
import { sendMail } from "./mail";

/** A redirect to a page of Voxium, with a message for it. */
export function toPage(env: Env, path: string, q: Record<string, string> = {}): NextResponse {
  const url = new URL(path, env.APP_URL);
  for (const [k, v] of Object.entries(q)) url.searchParams.set(k, v);
  return NextResponse.redirect(url, 303);
}

/** The client's address as Cloudflare saw it, for rate limits only. */
export const clientIp = (req: NextRequest) => req.headers.get("cf-connecting-ip") ?? "local";

/** The cookie that ties a sign-up link to the browser that asked for it. */
export const VERIFY_COOKIE = "voxium_verify";
const BROWSER = /^[A-Za-z0-9_-]{43}$/;

/** This browser's value for sign-up links: the one it has, or a new one to set with bindBrowser. */
export function browserValue(req: NextRequest): string {
  const have = req.cookies.get(VERIFY_COOKIE)?.value;
  return have && BROWSER.test(have) ? have : b64urlEncode(crypto.getRandomValues(new Uint8Array(32)));
}

/** Whether this browser is the one a link was asked for from. */
export async function sameBrowser(req: NextRequest, browserHash: string | null): Promise<boolean> {
  const have = req.cookies.get(VERIFY_COOKIE)?.value;
  return !!browserHash && !!have && BROWSER.test(have) && safeEqual(await sha256(have), browserHash);
}

/** Keep the browser's value for as long as a sign-up link works. */
export function bindBrowser(env: Env, res: NextResponse, value: string): NextResponse {
  res.cookies.set(VERIFY_COOKIE, value, { httpOnly: true, secure: env.APP_URL.startsWith("https://"), sameSite: "lax", path: "/api/auth/verify", maxAge: 24 * 3600 });
  return res;
}

/**
 * A link that confirms the address an account signed up with. It signs in only the browser that asked for it, and puts
 * the password chosen with it (passwordHash) in place when used, so whoever clicks it never ends up in an account with
 * a password someone else chose.
 */
export async function sendSignupLink(env: Env, user: { id: number }, email: string, browser: string, passwordHash: string | null): Promise<boolean> {
  const token = await issueToken(env.DB, { purpose: "verify", kind: "signup", email, user_id: user.id, password_hash: passwordHash, browser_hash: await sha256(browser) });
  return sendMail(env, {
    to: email,
    subject: "Confirm your email for Voxium",
    text: [
      "Confirm this address to finish setting up your Voxium account:",
      "",
      `${env.APP_URL}/api/auth/verify?token=${token}`,
      "",
      "The link works once, within 24 hours. Opened in the browser you signed up in, it signs you in; anywhere else, it asks you to choose your password. If you did not sign up, ignore this email.",
    ].join("\n"),
  });
}

/** A link to confirm an address for an account without a browser to tie it to: it asks for a password when used. */
export async function sendVerification(env: Env, user: { id: number }, email: string): Promise<boolean> {
  const token = await issueToken(env.DB, { purpose: "verify", kind: "signup", email, user_id: user.id });
  return sendMail(env, {
    to: email,
    subject: "Confirm your email for Voxium",
    text: [
      "Confirm this address to finish setting up your Voxium account:",
      "",
      `${env.APP_URL}/api/auth/verify?token=${token}`,
      "",
      "The link works once, within 24 hours, and asks you to choose your password. If you did not sign up, ignore this email.",
    ].join("\n"),
  });
}

/** A link that adds or changes the address of the named account. It works only for that account, signed in. */
export async function sendAddressChange(env: Env, user: { id: number; login: string }, email: string): Promise<boolean> {
  const token = await issueToken(env.DB, { purpose: "verify", kind: "change", email, user_id: user.id });
  return sendMail(env, {
    to: email,
    subject: "Confirm the new email address of your Voxium account",
    text: [
      `Someone signed in to the Voxium account ${user.login} asked to make this its email address. Confirm it while signed in to that account:`,
      "",
      `${env.APP_URL}/api/auth/verify?token=${token}`,
      "",
      "The link works once, within 24 hours, and only for that account. If you did not ask for this, ignore this email.",
    ].join("\n"),
  });
}
