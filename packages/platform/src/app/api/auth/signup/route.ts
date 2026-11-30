import type { NextRequest } from "next/server";
import { createAccount, getUserByEmail, hashPassword, isEmail, normalEmail, passwordHash, passwordProblem, setPassword, withinLimit } from "@/lib/accounts";
import { bindBrowser, browserValue, clientIp, sendSignupLink, toPage } from "@/lib/auth-routes";
import { getEnv } from "@/lib/env";
import { sendMail } from "@/lib/mail";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";

export const dynamic = "force-dynamic";

/**
 * Sign up with an email address and a password. The answer is the same whether the address is new or not, so that the
 * form cannot tell who has an account; the email says what to do instead.
 */
export async function POST(req: NextRequest) {
  const env = getEnv();
  if (!fromThisSite(req, env.APP_URL)) return toPage(env, "/signup", { error: "That request did not come from Voxium." });
  const fields = await readForm(req);
  if (!fields) return toPage(env, "/signup", { error: "The form was too large." });
  const text = (k: string) => fields.find(([n]) => n === k)?.[1] ?? "";
  const email = normalEmail(text("email"));
  const password = text("password");
  const name = text("name").replace(/[\p{C}]+/gu, " ").trim().slice(0, 100) || null;
  if (!isEmail(email)) return toPage(env, "/signup", { error: "Enter a valid email address." });
  const problem = passwordProblem(password, email);
  if (problem) return toPage(env, "/signup", { error: problem, email });
  if (!(await withinLimit(env.DB, `signup:ip:${clientIp(req)}`, 10, 60)) || !(await withinLimit(env.DB, `signup:email:${email}`, 3, 60))) {
    return toPage(env, "/signup", { error: "Too many sign-ups from here. Try again in an hour." });
  }

  // The link of this sign-up signs in only this browser, and puts this password in place only when it is used.
  const browser = browserValue(req);
  const done = () => bindBrowser(env, toPage(env, "/check-email", { for: "verify" }), browser);
  const existing = await getUserByEmail(env.DB, email);
  if (existing) {
    // Not verified yet: whoever set that account's password may not own the address. The link replaces it with this one.
    if (existing.email_verified !== 1 && (await passwordHash(env.DB, existing.id))) await sendSignupLink(env, existing, email, browser, await hashPassword(password));
    else
      await sendMail(env, {
        to: email,
        subject: "Your Voxium account",
        text: `Someone tried to sign up for Voxium with this address, which already has an account. Sign in at ${env.APP_URL}/signin, or reset your password at ${env.APP_URL}/forgot. If it was not you, ignore this email.`,
      });
    return done();
  }
  const user = await createAccount(env.DB, { email, verified: false, login: email, name });
  if (!user) return done();
  await setPassword(env.DB, user.id, password);
  await sendSignupLink(env, user, email, browser, null);
  return done();
}
