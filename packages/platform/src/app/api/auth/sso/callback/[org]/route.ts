import type { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { toPage } from "@/lib/auth-routes";
import { getEnv } from "@/lib/env";
import { OidcError } from "@/lib/oidc";
import { openSsoOrg } from "@/lib/open-org";
import { confirmSso, readAttempt, sameConnection, settleSso, SSO_COOKIE, SSO_NEXT, SSO_PATH } from "@/lib/sso";
import { getSso, markTested } from "@/lib/sso-store";
import { homeFor, INVITE_COOKIE, signedIn } from "@/lib/start-session";
import { audit, getOrg } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * Back from an organization's provider. Each organization has an address of its own here, so an answer from one
 * provider is never taken to another, and the attempt in the cookie works once. What the answer is worth is decided in
 * confirmSso (is it true) and settleSso (who is it here).
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ org: string }> }) {
  const env = getEnv();
  const orgId = Number((await params).org);
  const q = req.nextUrl.searchParams;
  const attempt = readAttempt(req.cookies.get(SSO_COOKIE)?.value, orgId, q.get("state"));
  const fail = (to: string, error: string, more: Record<string, string> = {}) => {
    const res = toPage(env, to, { error, ...more });
    res.cookies.delete({ name: SSO_COOKIE, path: SSO_PATH });
    return res;
  };
  if (!attempt) return fail("/sso", "Signing in with your company did not finish. Try again.");
  const [org, conn, me] = [await getOrg(env.DB, orgId), await getSso(env.DB, orgId), attempt.uid ? await currentUser() : null];
  if (!org || !sameConnection(conn, attempt)) return fail("/sso", "Single sign-on changed while you were signing in. Try again.");
  if (attempt.uid && me?.id !== attempt.uid) return fail("/sso", "You signed out meanwhile. Try again.");
  // An Owner who can change the connection is also testing it; nobody else gets in while it is off.
  const owner = me ? await openSsoOrg(orgId) : null;
  if (!conn.enabled && !owner) return fail("/sso", "That organization has no single sign-on.");
  const back = !conn.enabled ? `/orgs/${orgId}/sso` : "/sso";

  const code = q.get("code");
  if (!code || code.length > 4096) return fail(back, q.get("error") === "access_denied" ? "Your company's sign-in did not let you in. Ask whoever runs it to give you access to Voxium." : "Your company's sign-in did not finish. Try again.");
  let outcome;
  try {
    outcome = await settleSso(env, org, conn, await confirmSso(env, conn, attempt, code, q.get("iss")), me);
  } catch (err) {
    console.error("sso failed", orgId, (err as Error).message);
    return fail(back, err instanceof OidcError ? err.message : "Your company's sign-in could not be confirmed. Try again.");
  }
  if (!outcome.ok) {
    const res = fail(outcome.first ? "/signin" : back, outcome.error);
    if (outcome.first) res.cookies.set(SSO_NEXT, String(orgId), { httpOnly: true, secure: env.APP_URL.startsWith("https://"), sameSite: "lax", path: "/", maxAge: 3600 });
    return res;
  }
  if (owner) {
    if (!conn.tested_at) await audit(env.DB, orgId, outcome.user.id, "sso_tested", conn.issuer);
    await markTested(env.DB, conn.id);
  }
  const to = owner && !conn.required ? `/orgs/${orgId}/sso` : await homeFor(env.DB, outcome.user.id, req.cookies.get(INVITE_COOKIE)?.value);
  const res = await signedIn(env, outcome.user, to, outcome.access);
  res.cookies.delete({ name: SSO_COOKIE, path: SSO_PATH });
  res.cookies.delete(SSO_NEXT);
  return res;
}
