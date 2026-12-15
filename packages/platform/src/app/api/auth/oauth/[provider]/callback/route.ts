import { NextResponse, type NextRequest } from "next/server";
import { createAccount, getUserByEmail, identityUser, linkIdentity } from "@/lib/accounts";
import { currentUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { finishOAuth, isProvider, OAUTH_COOKIE, providerEnabled, readOAuthCookie } from "@/lib/oauth";
import { ONLY_SSO, personal } from "@/lib/session-access";
import { homeFor, signedIn, INVITE_COOKIE } from "@/lib/start-session";

export const dynamic = "force-dynamic";

const NAME = { google: "Google", gitlab: "GitLab" } as const;

/**
 * Back from Google or GitLab.com. Signing in finds the account linked to that identity, or makes a new one. An account
 * with the same address is never joined on its own: its owner signs in and links the provider in their settings.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const env = getEnv();
  const p = (await params).provider;
  const fail = (to: string, error: string) => {
    const url = new URL(to, env.APP_URL);
    url.searchParams.set("error", error);
    const res = NextResponse.redirect(url, 303);
    res.cookies.delete({ name: OAUTH_COOKIE, path: "/api/auth/oauth" });
    return res;
  };
  if (!isProvider(p) || !providerEnabled(env, p)) return fail("/signin", "That way of signing in is not available.");
  const attempt = readOAuthCookie(req.cookies.get(OAUTH_COOKIE)?.value, p, req.nextUrl.searchParams.get("state"));
  const code = req.nextUrl.searchParams.get("code");
  if (!attempt || !code) return fail("/signin", `Signing in with ${NAME[p]} did not finish. Try again.`);

  let profile;
  try {
    profile = await finishOAuth(env, p, code, attempt.verifier);
  } catch (err) {
    console.error("oauth failed", p, (err as Error).message);
    return fail("/signin", `${NAME[p]} could not confirm who you are. Try again.`);
  }
  const owner = await identityUser(env.DB, p, profile.subject);

  if (attempt.mode === "link") {
    const me = await currentUser();
    if (!me) return fail("/signin", "Sign in first, then link it.");
    if (!personal(me)) return fail("/settings", ONLY_SSO);
    if (owner && owner.id !== me.id) return fail("/settings", `That ${NAME[p]} account signs in to another Voxium account.`);
    if (!owner) await linkIdentity(env.DB, me.id, p, profile.subject, profile.email);
    const res = NextResponse.redirect(new URL("/settings#signin", env.APP_URL), 303);
    res.cookies.delete({ name: OAUTH_COOKIE, path: "/api/auth/oauth" });
    return res;
  }

  let user = owner;
  if (!user) {
    if (profile.email && (await getUserByEmail(env.DB, profile.email))) {
      return fail("/signin", `An account already uses ${profile.email}. Sign in to it, then link ${NAME[p]} in your settings.`);
    }
    // An address the provider has not verified is not taken, so nobody can claim someone else's.
    const email = profile.emailVerified ? profile.email : null;
    user = await createAccount(env.DB, { email, verified: !!email, login: `${p}:${profile.username}`.slice(0, 100), name: profile.name, avatar_url: profile.avatar });
    if (!user || !(await linkIdentity(env.DB, user.id, p, profile.subject, profile.email))) return fail("/signin", "The account could not be made. Try again.");
  }
  const res = await signedIn(env, user, await homeFor(env.DB, user.id, req.cookies.get(INVITE_COOKIE)?.value));
  res.cookies.delete({ name: OAUTH_COOKIE, path: "/api/auth/oauth" });
  return res;
}
