import { NextResponse, type NextRequest } from "next/server";
import { withinLimit } from "@/lib/accounts";
import { needPlan, ownerEmails } from "@/lib/billing";
import { getEnv } from "@/lib/env";
import { sendMail } from "@/lib/mail";
import { openText, sealText } from "@/lib/notify";
import { clientProblem, discover, fetchKeys, isPublicIssuer, issuerAddress, OidcError } from "@/lib/oidc";
import { openSsoOrg } from "@/lib/open-org";
import { fromThisSite } from "@/lib/same-origin";
import { hasProof } from "@/lib/session-access";
import { readForm } from "@/lib/setup";
import { companyDomain, dnsProves, ssoCallback } from "@/lib/sso";
import { addDomain, disableSso, domainTaken, enableSso, listDomains, markDomainVerified, removeDomain, removeSso, requireSso, saveSso } from "@/lib/sso-store";
import { audit } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * An organization's single sign-on, set up by an Owner signed in their own way, confirmed with GitHub now. It goes in
 * steps that cannot be skipped: the provider's addresses and client are checked when saved, DNS proves a domain, an
 * Owner's own sign-in through it tests it, then it can be turned on, and then required. An Owner the requirement shuts
 * out can do one thing here: stop requiring it, which every Owner is told of.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const env = getEnv();
  const back = (path: string, q: Record<string, string> = {}) => {
    const url = new URL(path, env.APP_URL);
    for (const [k, v] of Object.entries(q)) url.searchParams.set(k, v);
    return NextResponse.redirect(url, 303);
  };
  if (!fromThisSite(req, env.APP_URL)) return back("/dashboard", { error: "That request did not come from Voxium." });
  const open = await openSsoOrg((await params).id);
  if (!open) return back("/dashboard", { error: "Only an Owner, signed in with their own Voxium account, can set up single sign-on." });
  const { user, org, sso, locked } = open;
  const page = `/orgs/${org.id}/sso`;
  const fail = (error: string) => back(page, { error });
  const fields = await readForm(req);
  if (!fields) return fail("The form was too large or not sent from Voxium.");
  const text = (k: string) => (fields.find(([name]) => name === k)?.[1] ?? "").trim();
  const action = text("action");
  const note = (what: string, detail: string) => audit(env.DB, org.id, user.id, what, detail);

  if (action === "stop_requiring") {
    if (!sso?.required) return back(page);
    await requireSso(env.DB, org.id, false);
    await note(locked ? "sso_recovered" : "sso_not_required", locked ? "without single sign-on" : sso.issuer);
    if (locked) {
      const body = `${user.name ?? user.login} signed in to Voxium without your company's single sign-on and stopped ${org.account_login} requiring it.\n\nIf your provider is not working, that is the way back in. If you did not expect this, look at the activity log and require it again:\n\n${env.APP_URL}/orgs/${org.id}/sso`;
      for (const to of await ownerEmails(env.DB, org.id)) await sendMail(env, { to, subject: `${org.account_login} no longer requires single sign-on`, text: body });
    }
    return back(page);
  }
  if (locked) return fail(`${org.account_login} requires its single sign-on. Sign in through it first, or stop requiring it.`);

  if (action === "save" || action === "enable" || action === "add_domain") {
    const why = await needPlan(env, org.id, "org", "Single sign-on");
    // What is set up already keeps working on another plan, and its secret can be replaced.
    if (why && !(action === "save" && sso)) return fail(why);
  }

  switch (action) {
    case "save": {
      const issuer = issuerAddress(text("issuer"));
      const clientId = text("client_id");
      if (!issuer) return fail("Give the issuer as an https address on a public host name, such as https://your-company.okta.com.");
      if (isPublicIssuer(issuer)) return fail("Anyone can have an account with that provider, so it cannot say who works at your company. With Microsoft, use the address with your own tenant's id.");
      if (!/^[\x21-\x7e]{1,255}$/.test(clientId)) return fail("That does not look like a client id.");
      if (!(await withinLimit(env.DB, `sso-save:${org.id}`, 20, 60))) return fail("Too many attempts. Try again in an hour.");
      // Left empty, the secret stays, but only for the same provider: it is never sent to another address.
      const kept = !text("client_secret") && sso && sso.issuer.replace(/\/$/, "") === issuer && sso.client_id === clientId ? await openText(env.SESSION_SECRET, sso.secret_enc, "oidc") : null;
      const secret = text("client_secret") || kept;
      if (!secret || !/^[\x20-\x7e]{1,1000}$/.test(secret)) return fail("Give the client secret your provider shows for Voxium.");
      let found;
      try {
        found = await discover(issuer);
        if (isPublicIssuer(found.issuer)) return fail("Anyone can have an account with that provider, so it cannot say who works at your company.");
        if (!(await fetchKeys(found)).length) return fail("The provider publishes no keys to check its sign-ins with.");
        const problem = await clientProblem(found, { id: clientId, secret }, ssoCallback(env, org.id));
        if (problem) return fail(problem);
      } catch (err) {
        return fail(err instanceof OidcError ? err.message : "The provider could not be reached. Try again.");
      }
      const kind = await saveSso(env.DB, { org_id: org.id, issuer: found.issuer, client_id: clientId, secret_enc: await sealText(env.SESSION_SECRET, secret, "oidc"), updated_by: user.id });
      await note(kind === "new" ? (sso ? "sso_replaced" : "sso_connected") : "sso_secret_changed", `${found.issuer}, client ${clientId}`);
      return back(page);
    }
    case "remove": {
      if (!sso) return back(page);
      await removeSso(env.DB, org.id);
      await note("sso_removed", sso.issuer);
      return back(page);
    }
    case "add_domain": {
      const domain = companyDomain(text("domain"));
      if (!domain) return fail("Give a domain such as example.com: the part of your email addresses after the @.");
      if (await domainTaken(env.DB, org.id, domain)) return fail(`Another organization on Voxium proved ${domain} is its own. Write to us if it is yours.`);
      if (!(await addDomain(env.DB, org.id, domain, user.id))) return fail("That domain is listed already, or there are too many.");
      await note("sso_domain_added", domain);
      return back(`${page}#domains`);
    }
    case "verify_domain":
    case "remove_domain": {
      const row = (await listDomains(env.DB, org.id)).find((d) => d.id === Number(text("domain")));
      if (!row) return fail("That domain was not found.");
      if (action === "remove_domain") {
        await removeDomain(env.DB, org.id, row.id);
        await note("sso_domain_removed", row.domain);
        return back(`${page}#domains`);
      }
      if (row.verified_at) return back(`${page}#domains`);
      if (!(await withinLimit(env.DB, `sso-dns:${org.id}`, 60, 60))) return fail("Too many checks. Try again in an hour.");
      const proved = await dnsProves(row.domain, row.token);
      if (proved === null) return fail("DNS could not be asked just now. Try again in a minute.");
      if (!proved) return fail(`The record for ${row.domain} is not there yet. A new record can take an hour to show.`);
      if (!(await markDomainVerified(env.DB, org.id, row.id))) return fail(`Another organization on Voxium proved ${row.domain} is its own. Write to us if it is yours.`);
      await note("sso_domain_verified", row.domain);
      return back(`${page}#domains`);
    }
    case "enable": {
      if (!(await enableSso(env.DB, org.id))) return fail("Prove a domain and sign in through the provider once yourself before you turn it on.");
      await note("sso_enabled", sso?.issuer ?? "");
      return back(page);
    }
    case "disable": {
      if (!sso?.enabled) return back(page);
      await disableSso(env.DB, org.id);
      await note("sso_disabled", sso.issuer);
      return back(page);
    }
    case "require": {
      if (!sso?.enabled) return fail("Turn single sign-on on first.");
      // This very session went through it, as it is set now, and its Owner has a way of their own to sign in.
      if (!hasProof(user, org.id)) return fail("Sign in through your provider yourself first, so that you know it works.");
      await requireSso(env.DB, org.id, true);
      await note("sso_required", sso.issuer);
      return back(page);
    }
    default:
      return fail("Unknown action.");
  }
}
