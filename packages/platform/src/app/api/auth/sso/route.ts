import { NextResponse, type NextRequest } from "next/server";
import { isEmail, normalEmail, withinLimit } from "@/lib/accounts";
import { currentUser } from "@/lib/auth";
import { clientIp, toPage } from "@/lib/auth-routes";
import { getEnv } from "@/lib/env";
import { OidcError } from "@/lib/oidc";
import { openSsoOrg } from "@/lib/open-org";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";
import { SSO_COOKIE, SSO_PATH, startSso } from "@/lib/sso";
import { getSso, ssoForDomain } from "@/lib/sso-store";

export const dynamic = "force-dynamic";

/**
 * Start signing in through an organization's own provider: by a work email address, whose domain says which
 * organization's, or, signed in already, by the organization. Only a form of Voxium starts it, so no other site can have
 * someone connect an account. A connection that is off works only for an Owner, who is testing it.
 */
export async function POST(req: NextRequest) {
  const env = getEnv();
  if (!fromThisSite(req, env.APP_URL)) return toPage(env, "/sso", { error: "That request did not come from Voxium." });
  const fields = await readForm(req);
  const text = (k: string) => (fields?.find(([n]) => n === k)?.[1] ?? "").trim();
  const me = await currentUser();
  const orgId = Number(text("org")) || 0;
  const email = normalEmail(text("email"));
  const fail = (error: string) => toPage(env, "/sso", { error, ...(orgId ? { org: String(orgId) } : {}), ...(email ? { email: email.slice(0, 254) } : {}) });
  if (!(await withinLimit(env.DB, `sso:ip:${clientIp(req)}`, 200, 15))) return fail("Too many attempts. Wait 15 minutes.");

  let conn;
  if (orgId) {
    if (!me) return toPage(env, "/signin", { error: "Sign in first." });
    conn = await getSso(env.DB, orgId);
    if (conn && !conn.enabled && !(await openSsoOrg(orgId))) conn = null;
    if (!conn) return fail("That organization has no single sign-on.");
  } else {
    if (!isEmail(email)) return fail("Enter your work email address.");
    conn = await ssoForDomain(env.DB, email.slice(email.lastIndexOf("@") + 1));
    if (!conn) return fail("No organization has set up single sign-on for that address. Sign in another way, or ask your organization's Owner.");
  }
  try {
    const { url, cookie } = await startSso(env, conn, me?.id ?? 0, email || me?.email || null);
    const res = NextResponse.redirect(url, 303);
    res.cookies.set(SSO_COOKIE, cookie, { httpOnly: true, secure: env.APP_URL.startsWith("https://"), sameSite: "lax", path: SSO_PATH, maxAge: 600 });
    return res;
  } catch (err) {
    console.error("sso could not start", conn.org_id, (err as Error).message);
    return fail(err instanceof OidcError ? err.message : "Your company's sign-in could not be reached. Try again.");
  }
}
