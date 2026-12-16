import { redirect } from "next/navigation";
import { hasGithub } from "@/lib/accounts";
import { currentUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { listOrgsForUser } from "@/lib/store";
import { ErrorNotice, PageHeader } from "@/components/ui";
import { Icon } from "@/components/marketing";
import { SsoNotices } from "@/components/sso";

export const dynamic = "force-dynamic";

/**
 * Where a new account starts: connect the code, on GitHub (link the GitHub account, install the app) or on GitLab
 * (a workspace, then a project with its access token). Either can be done later from the settings.
 */
export default async function Onboarding({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/signin");
  const env = getEnv();
  const { error } = await searchParams;
  const orgs = await listOrgsForUser(env.DB, user);
  const github = orgs.filter((o) => o.account_type !== "Workspace");
  const workspaces = orgs.filter((o) => o.account_type === "Workspace" && (o.role === "owner" || o.role === "team_leader"));
  const linked = hasGithub(user);
  const ssoNotices = await SsoNotices({ user });
  const installUrl = `https://github.com/apps/${env.GITHUB_APP_SLUG}/installations/new`;

  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], ["Get started"]]}
        title={`Welcome${user.name ? `, ${user.name}` : ""}`}
        lead="Connect GitHub or GitLab so Voxium can check your code against your architecture rules."
      />
      <ErrorNotice error={error} />
      {ssoNotices}
      <div className="onboard">
        <section className="card onboard-card">
          <span className="onboard-ic" aria-hidden="true">
            <Icon name="github" size={22} />
          </span>
          <h2>GitHub</h2>
          <p className="muted">
            The Voxium GitHub app checks every pull request, and opens pull requests when you set up or change rules. Roles come from your GitHub
            organizations.
          </p>
          {!linked ? (
            <a className="btn" href="/api/auth/login">Connect your GitHub account</a>
          ) : (
            <>
              <p className="small">
                Connected as <strong>{user.login}</strong>.
              </p>
              <ol className="steps-list">
                <li>
                  <a href={installUrl}>Install the Voxium app</a> on your account or organization, for the repositories you choose.
                </li>
                <li>
                  <a href="/api/auth/login">Refresh your access</a> to see them on your dashboard.
                </li>
              </ol>
              {github.length > 0 && <a className="btn" href="/dashboard">Go to your {github.length} organization{github.length === 1 ? "" : "s"}</a>}
            </>
          )}
        </section>

        <section className="card onboard-card">
          <span className="onboard-ic" aria-hidden="true">
            <Icon name="branch" size={22} />
          </span>
          <h2>GitLab and Bitbucket</h2>
          <p className="muted">
            For GitLab.com or your own GitLab, and for Bitbucket Cloud. Create a workspace for your team, then connect a project or repository with
            an access token to check every merge request and pull request.
          </p>
          {workspaces.length > 0 && (
            <ul className="settings-links">
              {workspaces.map((w) => (
                <li key={w.id}>
                  <a href={`/orgs/${w.id}/settings#gitlab`}>Connect a GitLab project to {w.account_login}</a>
                  {" · "}
                  <a href={`/orgs/${w.id}/settings#bitbucket`}>Connect a Bitbucket repository</a>
                </li>
              ))}
            </ul>
          )}
          <form method="post" action="/api/workspaces" className="form-actions">
            <input type="text" name="name" required minLength={2} maxLength={60} placeholder="Workspace name, such as your team" aria-label="Workspace name" />
            <button type="submit" className={workspaces.length ? "secondary" : undefined}>Create a workspace</button>
          </form>
        </section>
      </div>
      <p className="muted small">
        You can connect the other one later from this page.{orgs.length > 0 && <> <a href="/dashboard">Skip to the dashboard</a></>}
      </p>
    </>
  );
}
