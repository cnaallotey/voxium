import { notFound, redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { getOrg, getRole, latestOrgRuleSet, listReposForUser } from "@/lib/store";
import { getNotifications } from "@/lib/notify";
import { openMemberOrg } from "@/lib/open-org";
import { listGitlabProjects } from "@/lib/gitlab-store";
import { listBitbucketRepos } from "@/lib/bitbucket-store";
import { ErrorNotice, Notice, OrgTabs, PageHeader } from "@/components/ui";
import { BillingCard } from "@/components/billing-card";
import { activeDevelopers, getBilling, planPrices, reviewAllowance } from "@/lib/billing";
import { chargebeeOn } from "@/lib/chargebee";
import { leaderRepos } from "@/lib/leader-scope";
import { listTrackers } from "@/lib/ticket-store";
import { OrgTrackersCard, trackerView } from "@/components/ticket-settings";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ error?: string; sent?: string; subscribed?: string }>;
}

const ROLE: Record<string, string> = { owner: "Owner", team_leader: "Team Leader", member: "Member" };
const ROLE_HINT: Record<string, string> = {
  owner: "You manage people and settings, and can approve rule changes.",
  team_leader: "You approve changes to the rules.",
  member: "You can request changes to the rules.",
};

/**
 * An organization's settings: its GitHub account and the Voxium app installation, the role GitHub gives you, and where
 * each thing an Owner or Team Leader manages is. Nothing here changes anything, so it reads the role on record; the
 * pages it links to ask GitHub again.
 */
export default async function OrgSettingsPage({ params, searchParams }: Props) {
  const user = await currentUser();
  if (!user) redirect("/signin");
  const env = getEnv();
  const org = await getOrg(env.DB, Number((await params).id));
  const role = org && (await getRole(env.DB, user, org.id));
  if (!org || !role) notFound();
  const repos = await listReposForUser(env.DB, user, org.id);
  const orgSet = await latestOrgRuleSet(env.DB, org.id);
  const isOrg = org.account_type === "Organization";
  const workspace = org.account_type === "Workspace";
  const installation = isOrg
    ? `https://github.com/organizations/${encodeURIComponent(org.account_login)}/settings/installations/${org.installation_id}`
    : `https://github.com/settings/installations/${org.installation_id}`;
  const owner = role === "owner";
  const notify = await getNotifications(env.DB, org.id);
  // The organization's GitLab projects are listed only for someone GitHub confirms right now is one of its people.
  const member = await openMemberOrg(org.id);
  const gitlab = member ? await listGitlabProjects(env.DB, org.id) : [];
  const bitbucket = member ? await listBitbucketRepos(env.DB, org.id) : [];
  const { error, sent, subscribed } = (await searchParams) ?? {};
  const billingOn = chargebeeOn(env);
  const billing = billingOn ? await getBilling(env.DB, org.id) : null;
  const prices = billingOn ? await planPrices(env) : null;
  const usage = billing?.plan ? { developers: await activeDevelopers(env.DB, org.id), reviews: (await reviewAllowance(env, org.id)).used } : undefined;
  const manager = owner || role === "team_leader";
  // Jira and Linear serve the whole organization: an Owner or a Team Leader of every repository connects them.
  const trackers = manager ? (await listTrackers(env.DB, org.id)).map(trackerView) : [];
  const connectsTrackers = owner || (role === "team_leader" && (await leaderRepos(env.DB, org.id, user.id)) === null);

  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [org.account_login, `/orgs/${org.id}/overview`], ["Settings"]]}
        title="Settings"
        lead="Your account details, plan, Slack messages, Jira and Linear, GitLab projects and Bitbucket repositories for this organization."
      />
      <OrgTabs id={org.id} current="settings" role={role} />
      <ErrorNotice error={error} />
      {sent && <Notice tone="info">The test message was sent to Slack.</Notice>}
      {subscribed && <Notice tone="info">Thank you. The plan below is what Chargebee has now; it can take a minute to show a new subscription.</Notice>}

      <section className="card settings-card" id="account">
        <h3>Account</h3>
        <dl className="kv">
          <dt>{workspace ? "Workspace" : "GitHub account"}</dt>
          <dd>
            {workspace ? (
              org.account_login
            ) : (
              <>
                <a href={`https://github.com/${encodeURIComponent(org.account_login)}`}>{org.account_login}</a> ({isOrg ? "organization" : "personal account"})
              </>
            )}
          </dd>
          <dt>Repositories</dt>
          <dd>
            {repos.length} you can open, {repos.filter((r) => r.status === "active").length} of them set up
          </dd>
          <dt>Organization rules</dt>
          <dd>{orgSet ? <>Version {orgSet.version}</> : "None yet"}</dd>
          <dt>Your role</dt>
          <dd>
            {ROLE[role] ?? role} <span className="muted small">{ROLE_HINT[role] ?? ""}</span>
          </dd>
        </dl>
      </section>

      {billingOn && <BillingCard orgId={org.id} owner={owner} billing={billing} prices={prices} usage={usage} />}

      {!workspace && (
      <section className="card settings-card" id="installation">
        <h3>The Voxium GitHub app</h3>
        <p className="muted small">
          This decides which repositories Voxium can see. Only {isOrg ? "an admin of the organization" : "the account holder"} can change it on GitHub.
        </p>
        <div className="form-actions">
          <a className="btn secondary" href={installation}>
            Choose repositories on GitHub
          </a>
          <a className="btn secondary" href="/api/auth/login">
            Refresh from GitHub
          </a>
        </div>
        <p className="muted small">After a change on GitHub, click Refresh from GitHub to see it here.</p>
        <p className="muted small">
          Uninstalling the app removes {org.account_login} and its repositories from Voxium. The rules stay in each repository, so your own build checks
          can keep using them.
        </p>
      </section>
      )}

      <section className="card settings-card" id="notifications">
        <div className="row">
          <h3>Slack notifications</h3>
          <span className={`badge ${notify.slack ? "ok" : ""}`}>{notify.slack ? `on ${notify.hint ?? ""}` : "off"}</span>
        </div>
        <p className="muted small">
          Voxium posts to a Slack channel when something needs attention. Messages name repositories, rules and files, never your code.
        </p>
        {owner ? (
          <>
            <form method="post" action={`/api/orgs/${org.id}/notifications`}>
              <input type="hidden" name="action" value="save" />
              <label>
                Slack webhook address {notify.slack && <span className="muted small">(leave empty to keep the current one)</span>}
                <input type="url" name="slack" placeholder="https://hooks.slack.com/services/…" autoComplete="off" spellCheck={false} />
              </label>
              <fieldset className="checks">
                <legend>What to post about</legend>
                <label className="check">
                  <input type="checkbox" name="proposal" defaultChecked={notify.events.proposal} /> New change requests waiting for approval
                </label>
                <label className="check">
                  <input type="checkbox" name="violation" defaultChecked={notify.events.violation} /> New rule breaks on the main branch
                </label>
                <label className="check">
                  <input type="checkbox" name="expiring" defaultChecked={notify.events.expiring} /> Exceptions ending within 7 days
                </label>
                <label className="check">
                  <input type="checkbox" name="contract" defaultChecked={notify.events.contract} /> Changes that break an API other services use, when approved and when merged
                </label>
              </fieldset>
              <p className="muted small">Each alert is sent once, in the morning.</p>
              <div className="form-actions">
                <button type="submit">Save Slack settings</button>
              </div>
            </form>
            {notify.slack && (
              <div className="form-actions">
                <form method="post" action={`/api/orgs/${org.id}/notifications`}>
                  <input type="hidden" name="action" value="test" />
                  <button type="submit" className="secondary">Send a test message</button>
                </form>
                <form method="post" action={`/api/orgs/${org.id}/notifications`}>
                  <input type="hidden" name="action" value="remove" />
                  <button type="submit" className="danger">Stop posting to Slack</button>
                </form>
              </div>
            )}
          </>
        ) : (
          <p className="muted small">Only an Owner can set this up.</p>
        )}
      </section>

      <OrgTrackersCard orgId={org.id} trackers={trackers} canConnect={connectsTrackers} manager={manager} />

      <section className="card settings-card" id="gitlab">
        <h3>GitLab projects</h3>
        <p className="muted small">
          Connect projects on GitLab.com or your own GitLab. Voxium checks each merge request and comments on it. <a href="/docs/gitlab">How it works</a>
        </p>
        {gitlab.length > 0 && (
          <ul className="settings-links">
            {gitlab.map((p) => (
              <li key={p.id}>
                <a href={`/gitlab/${p.id}`}>{p.path}</a> <span className="muted small">{new URL(p.host).host}</span>
              </li>
            ))}
          </ul>
        )}
        {manager ? (
          <form method="post" action={`/api/orgs/${org.id}/gitlab`}>
            <input type="hidden" name="action" value="connect" />
            <label>
              GitLab address
              <input type="url" name="host" defaultValue="https://gitlab.com" required />
            </label>
            <label>
              Project path
              <input type="text" name="project" placeholder="group/project" required maxLength={500} />
            </label>
            <label>
              Project access token <span className="muted small">(needs the Maintainer role)</span>
              <input type="password" name="token" required autoComplete="off" maxLength={200} />
            </label>
            <p className="muted small">
              The token is stored encrypted. Voxium only uses it to read merge requests, post results and manage its own webhook.
            </p>
            <details>
              <summary className="muted small">Technical details</summary>
              <p className="muted small">
                The token needs the Maintainer role and the <code>api</code> scope. The rules must be in <code>voxium/architecture.json</code> on the
                main branch: run <code>voxium init</code> there first. Each merge request gets the <code>voxium/rules</code> status, and the main branch
                is checked after each push.
              </p>
            </details>
            <div className="form-actions">
              <button type="submit">Connect this GitLab project</button>
            </div>
          </form>
        ) : (
          <p className="muted small">Only an Owner or Team Leader can connect projects.</p>
        )}
      </section>

      <section className="card settings-card" id="bitbucket">
        <h3>Bitbucket repositories</h3>
        <p className="muted small">
          Connect repositories on Bitbucket Cloud. Voxium checks each pull request and comments on it. <a href="/docs/bitbucket">How it works</a>
        </p>
        {bitbucket.length > 0 && (
          <ul className="settings-links">
            {bitbucket.map((r) => (
              <li key={r.id}>
                <a href={`/bitbucket/${r.id}`}>{r.full_name}</a>
              </li>
            ))}
          </ul>
        )}
        {manager ? (
          <form method="post" action={`/api/orgs/${org.id}/bitbucket`}>
            <input type="hidden" name="action" value="connect" />
            <label>
              Workspace
              <input type="text" name="workspace" placeholder="workspace" required maxLength={62} />
            </label>
            <label>
              Repository
              <input type="text" name="repository" placeholder="repository" required maxLength={100} />
            </label>
            <label>
              Repository access token <span className="muted small">(or a workspace access token)</span>
              <input type="password" name="token" required autoComplete="off" maxLength={500} />
            </label>
            <p className="muted small">
              The token is stored encrypted. Voxium only uses it to read pull requests, post results and manage its own webhook.
            </p>
            <details>
              <summary className="muted small">Technical details</summary>
              <p className="muted small">
                The token needs the scopes Repositories: Read and Admin, Pull requests: Write and Webhooks: Read and write. The rules must be in{" "}
                <code>voxium/architecture.json</code> on the main branch: run <code>voxium init</code> there first. Each pull request gets the{" "}
                <code>voxium/rules</code> build status.
              </p>
            </details>
            <div className="form-actions">
              <button type="submit">Connect this Bitbucket repository</button>
            </div>
          </form>
        ) : (
          <p className="muted small">Only an Owner or Team Leader can connect repositories.</p>
        )}
      </section>

      <section className="card settings-card" id="sso">
        <h3>Single sign-on</h3>
        <p className="muted small">
          Let your people sign in with their company account, and require it if you want. <a href="/docs/single-sign-on">How it works</a>
        </p>
        {owner ? (
          <div className="form-actions">
            <a className="btn secondary" href={`/orgs/${org.id}/sso`}>
              Set up single sign-on
            </a>
          </div>
        ) : (
          <p className="muted small">Only an Owner can set this up.</p>
        )}
      </section>

      <section className="card settings-card" id="roles">
        <h3>Roles</h3>
        <p className="muted small">
          {workspace ? "Owners choose everyone's role in this workspace." : <>GitHub decides who is an Owner: {isOrg ? "the admins of the organization" : "the holder of the account"}. Owners choose Team Leaders.</>}{" "}
          <a href="/docs/organizations#roles">More about roles</a>
        </p>
        <ul className="settings-links">
          {owner && (
            <li>
              <a href={`/orgs/${org.id}`}>People</a>: see who has which role.
            </li>
          )}
          {manager && (
            <li>
              <a href={`/orgs/${org.id}/rules`}>Organization rules</a>: rules every repository follows.
            </li>
          )}
          {owner && (
            <li>
              <a href={`/orgs/${org.id}/audit`}>Activity log</a>: who did what, and when.
            </li>
          )}
          <li>
            <a href={`/orgs/${org.id}/overview`}>Overview</a>: how each repository you can open is doing.
          </li>
        </ul>
      </section>
    </>
  );
}
