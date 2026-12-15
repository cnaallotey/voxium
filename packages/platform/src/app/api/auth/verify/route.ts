import type { NextRequest } from "next/server";
import { getUserByEmail, issueToken, markVerified, normalEmail, peekToken, publicName, setPasswordHash, useToken } from "@/lib/accounts";
import { currentUser } from "@/lib/auth";
import { sameBrowser, toPage, VERIFY_COOKIE } from "@/lib/auth-routes";
import { sendMail } from "@/lib/mail";
import { getEnv } from "@/lib/env";
import { ONLY_SSO, personal } from "@/lib/session-access";
import { homeFor, signedIn, INVITE_COOKIE } from "@/lib/start-session";
import { getUser } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * The link of a verification email. Two kinds:
 *
 * - A sign-up link confirms the address an account signed up with. In the browser that asked for it, it puts the
 *   password chosen with it in place, ends every other session and signs in. Anywhere else the password may be someone
 *   else's (anyone can sign up with any address), so it signs nobody in and asks the clicker to choose the password.
 * - An address-change link adds or changes the address of one account. It works only for that account, signed in, and
 *   starts no session.
 */
export async function GET(req: NextRequest) {
  const env = getEnv();
  const token = req.nextUrl.searchParams.get("token") ?? "";
  const gone = () => toPage(env, "/signin", { error: "That link has run out or was used already. Sign in to get a new one." });
  const peek = await peekToken(env.DB, token, "verify");
  const account = peek?.user_id ? await getUser(env.DB, peek.user_id) : null;
  if (!peek || !account) return gone();
  const email = normalEmail(peek.email);
  // Links from before kinds were kept: one for the account's own unverified address confirms it, any other changes it.
  const change = peek.kind === "change" || (peek.kind !== "signup" && (account.email !== email || account.email_verified === 1));

  if (change) {
    const me = await currentUser();
    if (!me || me.id !== account.id) {
      return toPage(env, "/signin", { error: `That link changes the email address of the Voxium account ${publicName(account)}. Sign in to that account, then open the link again.` });
    }
    if (!personal(me)) return toPage(env, "/settings", { error: ONLY_SSO });
    const t = await useToken(env.DB, token, "verify");
    if (!t || t.user_id !== me.id) return gone();
    const other = await getUserByEmail(env.DB, email);
    if (other && other.id !== me.id) return toPage(env, "/settings", { error: "That address belongs to another account now." });
    await markVerified(env.DB, me.id, email);
    // The old address hears of it, in case it was not its owner who changed it.
    if (me.email && me.email !== email && me.email_verified === 1) {
      await sendMail(env, {
        to: me.email,
        subject: "Your Voxium email address changed",
        text: `The email address of your Voxium account is now ${email}. If you did not change it, reset your password at ${env.APP_URL}/forgot and tell your workspace's Owner.`,
      });
    }
    return toPage(env, "/settings#email");
  }

  // A sign-up link: only for the address the account has now.
  if (account.email !== email) return gone();
  const t = await useToken(env.DB, token, "verify");
  if (!t || t.user_id !== account.id) return gone();
  if (account.email_verified === 1) return toPage(env, "/signin", { error: "That address is confirmed already. Sign in." });
  if (!(await sameBrowser(req, t.browser_hash))) {
    // Another browser: the address is the clicker's, but the password may not be. They choose it, which confirms the address.
    const reset = await issueToken(env.DB, { purpose: "reset", email, user_id: account.id });
    return toPage(env, "/reset", { token: reset, for: "verify" });
  }
  // The browser that signed up: the password it chose replaces whatever was there, and every other session ends.
  if (t.password_hash) await setPasswordHash(env.DB, account.id, t.password_hash);
  else await env.DB.prepare("UPDATE users SET session_version = session_version + 1 WHERE id = ?").bind(account.id).run();
  await markVerified(env.DB, account.id, email);
  const user = await getUser(env.DB, account.id);
  if (!user) return toPage(env, "/signin");
  const res = await signedIn(env, user, await homeFor(env.DB, user.id, req.cookies.get(INVITE_COOKIE)?.value));
  res.cookies.set(VERIFY_COOKIE, "", { path: "/api/auth/verify", maxAge: 0 });
  return res;
}
