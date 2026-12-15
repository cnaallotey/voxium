import { notFound, redirect } from "next/navigation";
import { SsoButton } from "@/components/sso";
import { ErrorNotice, Notice, OrgTabs, PageHeader } from "@/components/ui";
import { currentUser } from "@/lib/auth";
import { needPlan } from "@/lib/billing";
import { isWorkspace, openSsoOrg } from "@/lib/open-org";
import { hasProof, personal } from "@/lib/session-access";
import { recordName, recordValue, ssoCallback } from "@/lib/sso";
import { linkedCount, listDomains } from "@/lib/sso-store";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}

/** Setting up an organization's single sign-on, for its Owners signed in their own way, in the order it has to happen. */
export default async function OrgSsoPage({ params, searchParams }: Props) {
  const user = await currentUser();
  if (!user) redirect("/signin");
  const { id } = await params;
  const { error } = await searchParams;
  const open = await openSsoOrg(id);
  if (!open) {
    if (!personal(user)) {
      return (
        <>
          <PageHeader title="Single sign-on" />
          <Notice tone="warn">
            You signed in with your company&apos;s account. Single sign-on is set up by an Owner signed in with their own Voxium account: sign out, then
            sign in with your password or GitHub.
          </Notice>
        </>
      );
    }
    notFound();
  }
  const { env, org, sso, locked } = open;
  const action = `/api/orgs/${org.id}/sso`;
  const button = (what: string, label: string, className?: string) => (
    <form method="post" action={action} className="inline-form">
      <input type="hidden" name="action" value={what} />
      <button type="submit" className={className}>
        {label}
      </button>
    </form>
  );
  const header = (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [org.account_login, `/orgs/${org.id}/overview`], ["Settings", `/orgs/${org.id}/settings`], ["Single sign-on"]]}
        title="Single sign-on"
        lead="Let your people sign in to Voxium with their company account, through Okta, Microsoft Entra ID, Google Workspace, Auth0 or any OpenID Connect provider."
      />
      <ErrorNotice error={error} />
    </>
  );
  if (locked) {
    return (
      <>
        {header}
        <section className="card settings-card">
          <h3>{org.account_login} requires its single sign-on</h3>
          <p className="muted small">
            You signed in another way, so the organization stays shut. If your provider does not work, you can stop requiring it here. Every Owner is
            told by email, and the activity log keeps it.
          </p>
          <div className="form-actions">
            <SsoButton orgId={org.id} label={`Sign in with ${org.account_login}`} />
            {button("stop_requiring", "Stop requiring single sign-on", "danger")}
          </div>
        </section>
      </>
    );
  }
  const domains = await listDomains(env.DB, org.id);
  const proved = domains.filter((d) => d.verified_at);
  const why = await needPlan(env, org.id, "org", "Single sign-on");
  const linked = sso ? await linkedCount(env.DB, sso.id) : 0;
  const through = hasProof(open.user, org.id);

  return (
    <>
      {header}
      <OrgTabs id={org.id} current="settings" role="owner" />
      {why && <Notice tone="info">{why}</Notice>}

      <section className="card settings-card" id="provider">
        <div className="row">
          <h3>1. Your provider</h3>
          <span className={`badge ${sso ? "ok" : ""}`}>{sso ? "Connected" : "Not set up"}</span>
        </div>
        <p className="muted small">
          Make an application for Voxium at your provider, of the kind &quot;web&quot;, and give it this redirect address.{" "}
          <a href="/docs/single-sign-on">Steps for Okta, Entra ID and Google Workspace</a>
        </p>
        <p>
          <code>{ssoCallback(env, org.id)}</code>
        </p>
        <form method="post" action={action}>
          <input type="hidden" name="action" value="save" />
          <label>
            Issuer address
            <input type="url" name="issuer" required maxLength={500} placeholder="https://your-company.okta.com" defaultValue={sso?.issuer} spellCheck={false} />
          </label>
          <label>
            Client id
            <input type="text" name="client_id" required maxLength={255} autoComplete="off" defaultValue={sso?.client_id} spellCheck={false} />
          </label>
          <label>
            Client secret {sso && <span className="muted small">(leave empty to keep the current one)</span>}
            <input type="password" name="client_secret" required={!sso} maxLength={1000} autoComplete="off" />
          </label>
          <p className="muted small">
            The secret is stored encrypted and only sent to this provider. Voxium checks the address and the client when you save.
            {sso && " Another issuer or client id is a new connection: it starts off, and everyone connects again."}
          </p>
          <div className="form-actions">
            <button type="submit">{sso ? "Save" : "Connect the provider"}</button>
          </div>
        </form>
      </section>

      <section className="card settings-card" id="domains">
        <div className="row">
          <h3>2. Your email domains</h3>
          <span className={`badge ${proved.length ? "ok" : ""}`}>{proved.length ? `${proved.length} proved` : "None proved"}</span>
        </div>
        <p className="muted small">
          Only addresses in a domain you prove is yours can sign in. Add the record to the domain&apos;s DNS, then check it. A domain belongs to one
          organization.
        </p>
        {domains.map((d) => (
          <div key={d.id}>
            <p>
              <strong>{d.domain}</strong> <span className={`badge ${d.verified_at ? "ok" : "warn"}`}>{d.verified_at ? "Proved" : "Waiting for DNS"}</span>
            </p>
            {!d.verified_at && (
              <dl className="kv">
                <dt>Type</dt>
                <dd>TXT</dd>
                <dt>Name</dt>
                <dd>
                  <code>{recordName(d.domain)}</code>
                </dd>
                <dt>Value</dt>
                <dd>
                  <code>{recordValue(d.token)}</code>
                </dd>
              </dl>
            )}
            <div className="form-actions">
              {!d.verified_at && (
                <form method="post" action={action}>
                  <input type="hidden" name="action" value="verify_domain" />
                  <input type="hidden" name="domain" value={d.id} />
                  <button type="submit">Check the record</button>
                </form>
              )}
              <form method="post" action={action}>
                <input type="hidden" name="action" value="remove_domain" />
                <input type="hidden" name="domain" value={d.id} />
                <button type="submit" className="danger">Remove {d.domain}</button>
              </form>
            </div>
          </div>
        ))}
        <form method="post" action={action}>
          <input type="hidden" name="action" value="add_domain" />
          <label>
            Domain
            <input type="text" name="domain" required maxLength={200} placeholder="example.com" autoComplete="off" spellCheck={false} />
          </label>
          <div className="form-actions">
            <button type="submit" className={domains.length ? "secondary" : undefined}>Add a domain</button>
          </div>
        </form>
      </section>

      {sso && (
        <section className="card settings-card" id="on">
          <div className="row">
            <h3>3. Try it, and turn it on</h3>
            <span className={`badge ${sso.enabled ? "ok" : ""}`}>{sso.required ? "Required" : sso.enabled ? "On" : sso.tested_at ? "Tested, off" : "Not tested"}</span>
          </div>
          <p className="muted small">
            {sso.enabled
              ? `${linked} ${linked === 1 ? "person has" : "people have"} signed in with it. People start at ${env.APP_URL}/sso with their work email address.`
              : "Sign in with it once yourself. That connects your company account to this one, and shows that the provider works."}{" "}
            {isWorkspace(org)
              ? "A first sign-in makes an account and joins this workspace as a Member. You give other roles on the People page."
              : "People and roles still come from GitHub: each person signs in with GitHub once, then connects their company account."}
          </p>
          <div className="form-actions">
            {!through && proved.length > 0 && <SsoButton orgId={org.id} label="Sign in with it yourself" className={sso.tested_at ? "secondary" : undefined} />}
            {!sso.enabled && sso.tested_at && proved.length > 0 && button("enable", "Turn it on")}
            {sso.enabled === 1 && button("disable", "Turn it off", "secondary")}
            {button("remove", "Remove the connection", "danger")}
          </div>
          <p className="muted small">
            Turning it off ends the sessions it made. Removing it also removes {isWorkspace(org) ? "the Members who joined only through it" : "every connection to a company account"}.
          </p>
        </section>
      )}

      {sso?.enabled === 1 && (
        <section className="card settings-card" id="require">
          <div className="row">
            <h3>4. Require it</h3>
            <span className={`badge ${sso.required ? "ok" : ""}`}>{sso.required ? "Required" : "Optional"}</span>
          </div>
          <p className="muted small">
            When required, {org.account_login} opens only to someone who went through your provider. Passwords, GitHub, GitLab and Google still sign people
            in to Voxium and to their other organizations. If your provider fails, an Owner can sign in their own way and stop requiring it here.
          </p>
          {sso.required ? (
            button("stop_requiring", "Stop requiring it", "secondary")
          ) : through ? (
            button("require", "Require single sign-on")
          ) : (
            <p className="muted small">Sign in with it yourself first, above.</p>
          )}
        </section>
      )}
    </>
  );
}
