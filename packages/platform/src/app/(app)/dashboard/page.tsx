import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { canManage } from "@/lib/access";
import { listMemberships, listOrgsForUser, listReposForUser, newestSnapshots } from "@/lib/store";
import { snapshotData } from "@/lib/snapshot-view";
import { Empty, ErrorNotice, Notice, PageHeader, Stat, TableWrap } from "@/components/ui";
import { Icon } from "@/components/marketing";

export const dynamic = "force-dynamic";

const STATUS: Record<string, { label: string; cls: string }> = {
  connected: { label: "Not set up", cls: "" },
  setup_pr_open: { label: "Setup PR open", cls: "warn" },
  active: { label: "Active", cls: "ok" },
};

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/api/auth/login");
  const env = getEnv();
  const { error } = await searchParams;
  const orgs = await listOrgsForUser(env.DB, user.id);
  const withRepos = await Promise.all(orgs.map(async (o) => ({ org: o, repos: await listReposForUser(env.DB, user.id, o.id) })));
  const unreadable = (await listMemberships(env.DB, user.id)).filter((m) => m.state === "error");
  const installUrl = `https://github.com/apps/${env.GITHUB_APP_SLUG}/installations/new`;
  const all = withRepos.flatMap((w) => w.repos);
  const activeCount = all.filter((r) => r.status === "active").length;
  const openCount = all.filter((r) => r.status === "setup_pr_open").length;
  // Exceptions and overrides that ran out or run out within two weeks, in the repositories this person can open.
  const today = new Date().toISOString().slice(0, 10);
  const soon = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  const runningOut = (
    await Promise.all(
      all
        .filter((r) => r.status === "active")
        .map(async (repo) => {
          const data = snapshotData((await newestSnapshots(env.DB, repo.id)).any);
          return [
            ...(data?.exceptions ?? []).map((e) => ({ repo, kind: "Exception", rule: e.rule, what: e.file, owner: e.owner, expires: e.expires })),
            ...(data?.overrides ?? []).map((o) => ({ repo, kind: "Override", rule: o.rule, what: o.action === "disable" ? "off" : "warning", owner: o.owner, expires: o.expires })),
          ].filter((x) => x.expires <= soon);
        }),
    )
  )
    .flat()
    .sort((a, b) => (a.expires < b.expires ? -1 : a.expires > b.expires ? 1 : 0));

  return (
    <>
      <p className="dash-hello">Welcome back</p>
      <PageHeader
        title="Dashboard"
        meta={<span>Signed in as {user.login}</span>}
        actions={
          <>
            <a className="btn secondary" href="/api/auth/login" title="Read your organizations, roles and repositories from GitHub again">Refresh access</a>
            <a className="btn secondary" href={installUrl}>Add an organization</a>
          </>
        }
      />
      <ErrorNotice error={error} />

      {all.length > 0 && (
        <div className="stats">
          <Stat label="Organizations" value={withRepos.length} />
          <Stat label="Repositories" value={all.length} />
          <Stat label="Enforcing the rules" value={activeCount} tone={activeCount ? "ok" : undefined} />
          <Stat label="Setup pull requests open" value={openCount} />
        </div>
      )}

      {unreadable.map((m) => (
        <Notice tone="error" key={m.org_id}>
          Voxium could not read your access to {m.account_login}, so nothing from it is shown. The app may be suspended there, or
          an organization owner may still have to approve its permissions (Members, read). Then use Refresh access.
        </Notice>
      ))}

      {runningOut.length > 0 && (
        <section id="running-out">
          <h2>Running out soon</h2>
          <p className="muted small">
            Once an exception or override runs out, every pull request of its repository fails until it is renewed or removed. Propose a new expiry
            date, or fix what it covers.
          </p>
          <TableWrap>
            <table>
              <thead><tr><th>Runs out</th><th>Repository</th><th>What</th><th>Rule</th><th>Covers</th><th>Owner</th></tr></thead>
              <tbody>
                {runningOut.map((x, i) => (
                  <tr key={i}>
                    <td>{x.expires < today ? <span className="badge bad">expired {x.expires}</span> : <span className="badge warn">{x.expires}</span>}</td>
                    <td><a href={`/repos/${x.repo.id}/proposals`}>{x.repo.full_name}</a></td>
                    <td>{x.kind}</td>
                    <td><code>{x.rule}</code></td>
                    <td>{x.what}</td>
                    <td className="muted">{x.owner}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </section>
      )}

      {withRepos.length === 0 && unreadable.length === 0 && (
        <Empty>
          <p>No organizations connected yet. Install the Voxium GitHub App on the account or organization you want to protect.</p>
          <p className="small">Already installed? Sign in to your organization's single sign on at GitHub first, then use Refresh access.</p>
          <a className="btn" href={installUrl}>Install the GitHub App</a>
        </Empty>
      )}

      {withRepos.map(({ org, repos }) => {
        const canSetup = canManage(org.role);
        const manager = org.role === "owner" || org.role === "team_leader";
        return (
          <section key={org.id} className="dash-org" id={`org-${org.id}`}>
            <div className="dash-org-head">
              <h2>
                <span className="dash-org-av" aria-hidden="true">{org.account_login.slice(0, 1).toUpperCase()}</span>
                {org.account_login} <span className="badge">{org.role.replace("_", " ")}</span>
              </h2>
              <nav className="dash-org-links" aria-label={`${org.account_login} pages`}>
                <a href={`/orgs/${org.id}/overview`}>Overview</a>
                {manager && <a href={`/orgs/${org.id}/rules`}>Organization rules</a>}
                {org.role === "owner" && <a href={`/orgs/${org.id}`}>People</a>}
                {org.role === "owner" && <a href={`/orgs/${org.id}/audit`}>Audit log</a>}
              </nav>
            </div>
            {repos.length === 0 ? (
              <Empty>No repositories you can open are shared with the app.</Empty>
            ) : (
              <>
                {(() => {
                  const featured = repos.filter((r) => r.status !== "connected");
                  const rest = repos.filter((r) => r.status === "connected");
                  const action = (r: (typeof repos)[number]) =>
                    canSetup && r.level !== "read" && r.status !== "active" ? (
                      r.status === "setup_pr_open" ? (
                        <a className="btn secondary" href={`/repos/${r.id}/setup`} title="Edit the draft and replace the files in the setup pull request">
                          Review setup
                        </a>
                      ) : (
                        <form method="post" action={`/api/repos/${r.id}/setup/draft`}>
                          <button type="submit" title="Infers the architecture for you to review. Nothing is written to the repository yet.">Set up Voxium</button>
                        </form>
                      )
                    ) : null;
                  return (
                    <>
                      {featured.length > 0 && (
                        <div className="dash-repos">
                          {featured.map((r, i) => {
                            const s = STATUS[r.status] ?? STATUS.connected;
                            return (
                              <article className={`dash-repo ${s.cls}`} key={r.id} style={{ ["--i" as string]: i }}>
                                <div className="dash-repo-top">
                                  <span className="dash-repo-ic" aria-hidden="true">
                                    <Icon name={r.status === "active" ? "shield" : "branch"} size={18} />
                                  </span>
                                  <div className="dash-repo-name">
                                    <a href={`/repos/${r.id}`}>{r.full_name}</a>
                                    <span>{r.level} access</span>
                                  </div>
                                </div>
                                <div>
                                  <span className={`badge ${s.cls}`}>{s.label}</span>
                                </div>
                                <div className="dash-repo-foot">
                                  {r.setup_pr_url ? <a href={r.setup_pr_url}>Setup pull request</a> : <span />}
                                  {action(r)}
                                </div>
                              </article>
                            );
                          })}
                        </div>
                      )}
                      {rest.length > 0 && (
                        <>
                          <p className="dash-sub">
                            Not set up yet <span>{rest.length}</span>
                          </p>
                          <div className="dash-list">
                            {rest.map((r) => (
                              <div className="dash-row" key={r.id}>
                                <span className="side-dot" aria-hidden="true" />
                                <a href={`/repos/${r.id}`} className="dash-row-name" title={r.full_name}>
                                  {r.full_name.split("/")[1] ?? r.full_name}
                                </a>
                                <span className="dash-row-level">{r.level}</span>
                                {action(r)}
                              </div>
                            ))}
                          </div>
                        </>
                      )}
                    </>
                  );
                })()}
              </>
            )}
          </section>
        );
      })}
    </>
  );
}
