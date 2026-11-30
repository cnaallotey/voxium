import { NextResponse, type NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { fromThisSite } from "@/lib/same-origin";
import { SESSION_COOKIE } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * Sign out: only a form sent from Voxium does it, so no link or image elsewhere can. The account's session version goes
 * up, so a copy of the session cookie stops working too, on every device.
 */
export async function POST(req: NextRequest) {
  const env = getEnv();
  if (!fromThisSite(req, env.APP_URL)) {
    const url = new URL("/signout", env.APP_URL);
    url.searchParams.set("error", "That request did not come from Voxium.");
    return NextResponse.redirect(url, 303);
  }
  const user = await currentUser();
  if (user) await env.DB.prepare("UPDATE users SET session_version = session_version + 1 WHERE id = ?").bind(user.id).run();
  const res = NextResponse.redirect(new URL("/", env.APP_URL), 303);
  res.cookies.delete(SESSION_COOKIE);
  return res;
}

/** An old sign-out link: it signs nobody out, and leads to the page with the button that does. */
export async function GET() {
  return NextResponse.redirect(new URL("/signout", getEnv().APP_URL), 303);
}
