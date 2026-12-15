import { NextResponse, type NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { ONLY_SSO, personal } from "@/lib/session-access";
import { isProvider, OAUTH_COOKIE, providerEnabled, startOAuth } from "@/lib/oauth";

export const dynamic = "force-dynamic";

/** Start signing in with Google or GitLab.com, or, with ?mode=link and signed in, linking it to the account. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const env = getEnv();
  const p = (await params).provider;
  if (!isProvider(p) || !providerEnabled(env, p)) return NextResponse.redirect(new URL("/signin?error=provider", env.APP_URL), 303);
  const mode = req.nextUrl.searchParams.get("mode") === "link" ? "link" : "login";
  if (mode === "link") {
    const me = await currentUser();
    if (!me) return NextResponse.redirect(new URL("/signin", env.APP_URL), 303);
    if (!personal(me)) return NextResponse.redirect(new URL(`/settings?error=${encodeURIComponent(ONLY_SSO)}`, env.APP_URL), 303);
  }
  const { url, cookie } = await startOAuth(env, p, mode);
  const res = NextResponse.redirect(url, 303);
  res.cookies.set(OAUTH_COOKIE, cookie, { httpOnly: true, secure: env.APP_URL.startsWith("https://"), sameSite: "lax", path: "/api/auth/oauth", maxAge: 600 });
  return res;
}
