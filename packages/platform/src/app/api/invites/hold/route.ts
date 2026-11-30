import { NextResponse, type NextRequest } from "next/server";
import { peekToken } from "@/lib/accounts";
import { getEnv } from "@/lib/env";
import { INVITE_COOKIE } from "@/lib/start-session";

export const dynamic = "force-dynamic";

/**
 * Keep an invitation while its guest signs up or signs in, so that whichever way they finish, they come back to it.
 * Only a link that still stands is kept, and only for as long as it lasts at most.
 */
export async function GET(req: NextRequest) {
  const env = getEnv();
  const token = req.nextUrl.searchParams.get("token") ?? "";
  const t = await peekToken(env.DB, token, "invite");
  if (!t) return NextResponse.redirect(new URL("/invite", env.APP_URL), 303);
  const signup = req.nextUrl.searchParams.get("to") === "signup";
  const to = new URL(signup ? "/signup" : "/signin", env.APP_URL);
  to.searchParams.set("email", t.email);
  if (!signup) to.searchParams.set("next", "/invite");
  const res = NextResponse.redirect(to, 303);
  res.cookies.set(INVITE_COOKIE, token, { httpOnly: true, secure: env.APP_URL.startsWith("https://"), sameSite: "lax", path: "/", maxAge: 7 * 86_400 });
  return res;
}
