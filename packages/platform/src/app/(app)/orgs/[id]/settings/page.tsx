import { notFound, redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { getOrg, getRole, latestOrgRuleSet, listReposForUser } from "@/lib/store";
import { OrgTabs, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
}

const ROLE: Record<string, string> = { owner: "Owner", team_leader: "Team Leader", member: "Member" };

/**
 * An organization's settings: its GitHub account and the Voxium app installation, the role GitHub gives you, and where
 * each thing an Owner or Team Leader manages is. Nothing here changes anything, so it reads the role on record; the
 * pages it links to ask GitHub again.
 */
export default async function OrgSettingsPage({ params }: Props) {
  const user = await currentUser();
  if (!user) redirect("/api/auth/login");
  const env = getEnv();
  const org = await getOrg(env.DB, Number((await params).id));
  const role = org && (await getRole(env.DB, user.id, org.id));
  if (!org || !role) notFound();
  const repos = await listReposForUser(env.DB, user.id, org.id);
  const orgSet = await latestOrgRuleSet(env.DB, org.id);
  const isOrg = org.account_type === "Organization";
  const installation = isOrg
    ? `https://github.com/organizations/${encodeURIComponent(org.account_login)}/settings/installations/${org.installation_id}`
    : `https://github.com/settings/installations/${org.installation_id}`;
  const owner = role === "owner";
  const manager = owner || role === "team_leader";

  return (
    <>
      <PageHeader crumbs={[["Dashboard", "/dashboard"], [org.account_login, `/orgs/${org.id}/overview`], ["Settings"]]} title="Settings" />
      <OrgTabs id={org.id} current="settings" role={role} />

      <section className="card settings-card" id="account">
        <h3>Account</h3>
        <dl className="kv">
          <dt>GitHub account</dt>
          <dd>
            <a href={`https://github.com/${encodeURIComponent(org.account_login)}`}>{org.account_login}</a> ({isOrg ? "organization" : "personal account"})
          </dd>
          <dt>Repositories</dt>
          <dd>
            {repos.length} you can open, {repos.filter((r) => r.status === "active").length} of them set up
          </dd>
          <dt>Organization rules</dt>
          <dd>{orgSet ? <>version {orgSet.version}</> : "none yet"}</dd>
          <dt>Your role</dt>
          <dd>{ROLE[role] ?? role}</dd>
        </dl>
      </section>

      <section className="card settings-card" id="installation">
        <h3>The Voxium GitHub App</h3>
        <p className="muted small">
          Which repositories Voxium can see, and its permissions, are set on GitHub by {isOrg ? "an admin of the organization" : "the account holder"}.
          After a change, use <strong>Refresh access</strong> on the dashboard to see it here.
        </p>
        <div className="form-actions">
          <a className="btn secondary" href={installation}>
            Manage the installation on GitHub
          </a>
          <a className="btn secondary" href="/api/auth/login">
            Refresh access
          </a>
        </div>
        <p className="muted small">
          Uninstalling the app removes {org.account_login} and its repositories from Voxium. The rules stay in each repository, so the CLI and CI keep
          enforcing them.
        </p>
      </section>

      <section className="card settings-card" id="roles">
        <h3>Roles</h3>
        <p className="muted small">
          GitHub decides who is an Owner: {isOrg ? "the admins of the organization" : "the holder of the account"}. Owners choose Team Leaders, who
          approve changes to the rules. Roles are read from GitHub again at every sign in, and anything that matters, such as approving, asks GitHub at
          that moment. <a href="/docs/organizations#roles">More about roles</a>
        </p>
        <ul className="settings-links">
          {owner && (
            <li>
              <a href={`/orgs/${org.id}`}>People</a>: choose Team Leaders.
            </li>
          )}
          {manager && (
            <li>
              <a href={`/orgs/${org.id}/rules`}>Organization rules</a>: one rule set for every repository.
            </li>
          )}
          {owner && (
            <li>
              <a href={`/orgs/${org.id}/audit`}>Audit log</a>: who did what, with CSV and JSON export.
            </li>
          )}
          <li>
            <a href={`/orgs/${org.id}/overview`}>Overview</a>: the debt and exceptions of each repository you can open.
          </li>
        </ul>
      </section>
    </>
  );
}
