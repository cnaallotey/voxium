import type { NextRequest } from "next/server";
import { getUserByEmail, hashPassword, isEmail, normalEmail, passwordHash, verifyPassword, withinLimit } from "@/lib/accounts";
import { bindBrowser, browserValue, clientIp, sendSignupLink, toPage } from "@/lib/auth-routes";
import { getEnv } from "@/lib/env";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";
import { homeFor, signedIn, INVITE_COOKIE } from "@/lib/start-session";

export const dynamic = "force-dynamic";

/** A hash nobody's password matches, checked when there is no account, so that both answers take as long. */
let dummy: Promise<string> | null = null;

/** Sign in with an email address and a password, for a verified address, within the rate limits. */
export async function POST(req: NextRequest) {
  const env = getEnv();
  if (!fromThisSite(req, env.APP_URL)) return toPage(env, "/signin", { error: "That request did not come from Voxium." });
  const fields = await readForm(req);
  if (!fields) return toPage(env, "/signin", { error: "The form was too large." });
  const text = (k: string) => fields.find(([n]) => n === k)?.[1] ?? "";
  const email = normalEmail(text("email"));
  const password = text("password");
  const wrong = () => toPage(env, "/signin", { error: "That email and password do not match an account.", email });
  if (!isEmail(email) || !password || password.length > 200) return wrong();
  if (!(await withinLimit(env.DB, `login:email:${email}`, 10, 15)) || !(await withinLimit(env.DB, `login:ip:${clientIp(req)}`, 50, 15))) {
    return toPage(env, "/signin", { error: "Too many attempts. Wait 15 minutes, or reset your password.", email });
  }
  const user = await getUserByEmail(env.DB, email);
  const hash = user ? await passwordHash(env.DB, user.id) : null;
  if (!user || !hash) {
    await verifyPassword(password, await (dummy ??= hashPassword("voxium-no-account")));
    return wrong();
  }
  if (!(await verifyPassword(password, hash))) return wrong();
  if (user.email_verified !== 1) {
    // This browser knows the password, so the link may sign it in; it changes no password.
    const browser = browserValue(req);
    await sendSignupLink(env, user, email, browser, null);
    return bindBrowser(env, toPage(env, "/check-email", { for: "verify" }), browser);
  }
  return signedIn(env, user, await homeFor(env.DB, user.id, req.cookies.get(INVITE_COOKIE)?.value));
}
