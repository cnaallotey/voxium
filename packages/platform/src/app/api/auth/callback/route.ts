import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/env";
import { linkGithub } from "@/lib/accounts";
import { currentUser } from "@/lib/auth";
import { homeFor, signedIn, INVITE_COOKIE } from "@/lib/start-session";
import { gh, ok } from "@/lib/github";
import { ONLY_SSO, personal } from "@/lib/session-access";
import { syncAccess } from "@/lib/sign-in";
import { getUser, upsertUser, type UserRow } from "@/lib/store";

export const dynamic = "force-dynamic";

interface GhUser {
  id: number;
  login: string;
  name: string | null;
  avatar_url: string | null;
}
export async function GET(req: NextRequest) {
  const env = getEnv();
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const expected = req.cookies.get("voxium_oauth_state")?.value;
  if (!code || !state || !expected || state !== expected) {
    return NextResponse.redirect(`${env.APP_URL}/signin?error=${encodeURIComponent("Signing in with GitHub did not finish. Try again.")}`);
  }

  const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": "voxium-platform" },
    body: JSON.stringify({
      client_id: env.GITHUB_CLIENT_ID,
      client_secret: env.GITHUB_CLIENT_SECRET,
      code,
      redirect_uri: `${env.APP_URL}/api/auth/callback`,
    }),
  });
  const tokenJson = (await tokenRes.json()) as { access_token?: string };
  if (!tokenJson.access_token) return NextResponse.redirect(`${env.APP_URL}/signin?error=${encodeURIComponent("GitHub did not confirm who you are. Try again.")}`);
  const userToken = tokenJson.access_token;

  // Signed in already: GitHub is linked to this account (or its access refreshed), never swapped for another account.
  const me = await currentUser();
  const toSettings = (error: string) => {
    const to = new URL("/settings", env.APP_URL);
    to.searchParams.set("error", error);
    return NextResponse.redirect(to, 303);
  };
  let ghUser: GhUser;
  try {
    ghUser = await ok<GhUser>(await gh(userToken, "/user"), "read user");
  } catch (err) {
    console.error("sign in failed", err);
    return NextResponse.redirect(`${env.APP_URL}/signin?error=${encodeURIComponent("GitHub could not be reached. Try again.")}`);
  }
  let user: UserRow;
  // A session from a company's provider links nothing, but someone with this GitHub account already may sign in with it.
  if (me && !personal(me) && me.github_id !== ghUser.id) return toSettings(ONLY_SSO);
  if (me) {
    const linked = await linkGithub(env.DB, me.id, ghUser);
    if (linked === "swap") return toSettings(`This account is linked to another GitHub account, not ${ghUser.login}. Sign out of GitHub and sign in as that one.`);
    if (linked === "taken") return toSettings(`The GitHub account ${ghUser.login} signs in to another Voxium account.`);
    user = (await getUser(env.DB, me.id))!;
  } else {
    user = await upsertUser(env.DB, { github_id: ghUser.id, login: ghUser.login, name: ghUser.name, avatar_url: ghUser.avatar_url });
  }
  // A suspended account gets no session and no sync of its access.
  if (user.suspended_at) return signedIn(env, user, "/signin");
  try {
    await syncAccess(env, user, userToken);
  } catch (err) {
    console.error("sign in failed", err);
    return NextResponse.redirect(`${env.APP_URL}/signin?error=${encodeURIComponent("GitHub could not be reached. Try again.")}`);
  }

  const res = await signedIn(env, user, await homeFor(env.DB, user.id, req.cookies.get(INVITE_COOKIE)?.value), { proofs: me?.access?.proofs });
  res.cookies.delete("voxium_oauth_state");
  return res;
}
