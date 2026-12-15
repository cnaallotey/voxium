import { NextResponse } from "next/server";
import type { Env } from "./env";
import { createSessionToken, SESSION_COOKIE, sessionMaxAge } from "./session";
import type { SessionAccess } from "./session-access";
import type { UserRow } from "./store";

/**
 * A redirect that signs someone in: the session cookie, with the account's session version. `access` says what else the
 * session is worth: the organizations whose sign-on it went through, and whether only those vouched for it.
 */
export async function signedIn(env: Env, user: UserRow, to: string, access?: Partial<SessionAccess>): Promise<NextResponse> {
  // A suspended account gets no session, whichever way it signed in.
  if (user.suspended_at) {
    const url = new URL("/signin", env.APP_URL);
    url.searchParams.set("error", "This account is suspended. Contact the operators of this Voxium.");
    return NextResponse.redirect(url, 303);
  }
  const res = NextResponse.redirect(new URL(to, env.APP_URL), 303);
  res.cookies.set(SESSION_COOKIE, await createSessionToken(env.SESSION_SECRET, {
    uid: user.id,
    login: user.login,
    sv: user.session_version ?? 0,
    ...(access?.proofs?.length ? { sso: access.proofs } : {}),
    ...(access?.only ? { only: 1 as const } : {}),
    ...(access?.exp ? { exp: access.exp } : {}),
  }), {
    httpOnly: true,
    secure: env.APP_URL.startsWith("https://"),
    sameSite: "lax",
    path: "/",
    maxAge: sessionMaxAge,
  });
  return res;
}

/** The cookie that holds an invitation while its guest signs up or signs in. */
export const INVITE_COOKIE = "voxium_invite";
const INVITE = /^[A-Za-z0-9_-]{43}$/;

/**
 * Where someone goes after signing in: the invitation they came with, if it still stands; otherwise onboarding until
 * they belong to an organization or a workspace.
 */
export async function homeFor(db: import("./d1").D1Database, userId: number, invite?: string | null): Promise<string> {
  if (invite && INVITE.test(invite)) {
    const { peekToken } = await import("./accounts");
    if (await peekToken(db, invite, "invite")) return `/invite?token=${invite}`;
  }
  const row = await db.prepare("SELECT 1 AS x FROM memberships WHERE user_id = ? AND state = 'active' LIMIT 1").bind(userId).first();
  return row ? "/dashboard" : "/onboarding";
}
