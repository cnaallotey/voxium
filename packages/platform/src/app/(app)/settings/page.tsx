import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { listOrgsForUser } from "@/lib/store";
import { Empty, PageHeader, TableWrap } from "@/components/ui";

export const dynamic = "force-dynamic";

const ROLE: Record<string, string> = { owner: "Owner", team_leader: "Team Leader", member: "Member" };

/**
 * Your account: who GitHub says you are, what Voxium keeps about you, your organizations and roles, and the ways out:
 * signing out here and revoking Voxium's access on GitHub.
 */
export default async function AccountSettingsPage() {
  const user = await currentUser();
  if (!user) redirect("/api/auth/login");
  const env = getEnv();
  const orgs = await listOrgsForUser(env.DB, user.id);
  const authorization = `https://github.com/settings/connections/applications/${encodeURIComponent(env.GITHUB_CLIENT_ID)}`;

  return (
    <>
      <PageHeader crumbs={[["Dashboard", "/dashboard"], ["Settings"]]} title="Account settings" />

      <section className="card settings-card" id="profile">
        <h3>Your GitHub account</h3>
        <dl className="kv">
          <dt>Login</dt>
          <dd>
            <a href={`https://github.com/${encodeURIComponent(user.login)}`}>{user.login}</a>
          </dd>
          <dt>Name</dt>
          <dd>{user.name ?? <span className="muted">not set on GitHub</span>}</dd>
        </dl>
        <p className="muted small">
          Voxium keeps your GitHub id, login, name and avatar address, and your role and access to repositories as GitHub reports them. They are read
          from GitHub again at every sign in, so change them there. See the <a href="/legal/privacy">Privacy Policy</a> for what else is kept and how to
          ask for it to be deleted.
        </p>
      </section>

      <section className="card settings-card" id="organizations">
        <h3>Organizations</h3>
        {orgs.length === 0 ? (
          <Empty>No organizations yet. Install the Voxium GitHub App on an account or organization, then refresh your access.</Empty>
        ) : (
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Organization</th>
                  <th>Your role</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {orgs.map((o) => (
                  <tr key={o.id}>
                    <td>
                      <a href={`/orgs/${o.id}/overview`}>{o.account_login}</a>
                    </td>
                    <td>{ROLE[o.role] ?? o.role}</td>
                    <td>
                      <a href={`/orgs/${o.id}/settings`}>Settings</a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </section>

      <section className="card settings-card" id="session">
        <h3>Session and access</h3>
        <p className="muted small">
          A session lasts 8 hours. Refreshing your access reads your organizations, roles and repositories from GitHub again, as signing in does.
        </p>
        <div className="form-actions">
          <a className="btn secondary" href="/api/auth/login">
            Refresh access
          </a>
          <a className="btn secondary" href="/api/auth/logout">
            Sign out
          </a>
        </div>
        <p className="muted small">
          To stop Voxium signing you in at all, revoke its authorization on GitHub. That does not uninstall the Voxium app from an organization; an
          organization's admins do that in its settings.
        </p>
        <a className="btn danger" href={authorization}>
          Revoke Voxium on GitHub
        </a>
      </section>
    </>
  );
}
