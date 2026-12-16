import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { canManage } from "@/lib/access";
import { listMemberships, listOrgsForUser, listReposForUser, newestSnapshots } from "@/lib/store";
import { snapshotData } from "@/lib/snapshot-view";
import { Empty, ErrorNotice, MoreDetails, Notice, PageHeader, Stat, TableWrap } from "@/components/ui";
import { Icon } from "@/components/marketing";
import { SsoNotices } from "@/components/sso";
import { personal } from "@/lib/session-access";

export const dynamic = "force-dynamic";

/** What someone can do with a repository, as GitHub says, in words. */
const LEVEL: Record<string, string> = { admin: "You can manage it", write: "You can edit it", read: "View only" };

const STATUS: Record<string, { label: string; cls: string }> = {
  connected: { label: "Not set up", cls: "" },
  setup_pr_open: { label: "Setting up", cls: "warn" },
  active: { label: "Protected", cls: "ok" },
};

const ROLE: Record<string, string> = { owner: "Owner", team_leader: "Team Leader", member: "Member" };

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ error?: string; q?: string; status?: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/signin");
  const env = getEnv();
  const { error, q: rawQ, status: rawStatus } = await searchParams;
  // A filter of the repositories by name and status, read from the address, so it works without script and can be linked.
  const q = typeof rawQ === "string" ? rawQ.trim().toLowerCase().slice(0, 100) : "";
  const statusFilter = typeof rawStatus === "string" && Object.hasOwn(STATUS, rawStatus) ? rawStatus : "";
  const matches = (r: { full_name: string; status: string }) => (!q || r.full_name.toLowerCase().includes(q)) && (!statusFilter || r.status === statusFilter);
  const orgs = await listOrgsForUser(env.DB, user);
  const withRepos = await Promise.all(orgs.map(async (o) => ({ org: o, repos: await listReposForUser(env.DB, user, o.id) })));
  const unreadable = personal(user) ? (await listMemberships(env.DB, user.id)).filter((m) => m.state === "error") : [];
  const ssoNotices = await SsoNotices({ user });
  const installUrl = `https://github.com/apps/${env.GITHUB_APP_SLUG}/installations/new`;
  const all = withRepos.flatMap((w) => w.repos);
  const activeCount = all.filter((r) => r.status === "active").length;
  const openCount = all.filter((r) => r.status === "setup_pr_open").length;
  const notSetUpCount = all.length - activeCount - openCount;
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
            ...(data?.overrides ?? []).map((o) => ({ repo, kind: "Exception for organization rules", rule: o.rule, what: o.action === "disable" ? "rule turned off" : "rule lowered to a warning", owner: o.owner, expires: o.expires })),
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
        lead="See which repositories Voxium protects, and what to do next for each one."
        actions={
          <>
            {user.github_id > 0 && (
              <a className="btn secondary" href="/api/auth/login" title="Read your organizations, roles and repositories from GitHub again">Refresh from GitHub</a>
            )}
            <a className="btn secondary" href="/onboarding">Connect GitHub or GitLab</a>
          </>
        }
      />
      <ErrorNotice error={error} />

      {all.length > 0 && (
        <div className="stats">
          <Stat label="Repositories" value={all.length} />
          <Stat label="Protected" value={activeCount} tone={activeCount ? "ok" : undefined} hint="Voxium checks every pull request" />
          <Stat label="Setting up" value={openCount} hint="Setup pull request waiting to be merged" />
          <Stat label="Not set up" value={notSetUpCount} hint="Not checked yet" />
        </div>
      )}

      {ssoNotices}
      {unreadable.map((m) => (
        <Notice tone="error" key={m.org_id}>
          Voxium could not read your access to {m.account_login}, so nothing from it is shown. The app may be suspended there, or an
          organization owner must approve its permissions on GitHub; then use Refresh from GitHub.
        </Notice>
      ))}

      {runningOut.length > 0 && (
        <section id="running-out">
          <h2>Running out soon</h2>
          <p className="hint">
            An exception switches a rule off for some files until a date. Once it ends, pull requests in that repository fail the Voxium check until
            you renew it or fix the files.
          </p>
          <TableWrap>
            <table>
              <thead><tr><th>Ends</th><th>Repository</th><th>What ends</th><th>Owner</th></tr></thead>
              <tbody>
                {runningOut.map((x, i) => (
                  <tr key={i}>
                    <td>{x.expires < today ? <span className="badge bad">Ended {x.expires}</span> : <span className="badge warn">Ends {x.expires}</span>}</td>
                    <td><a href={`/repos/${x.repo.id}/proposals`} title="Request a new end date">{x.repo.full_name}</a></td>
                    <td>
                      {x.kind}
                      <MoreDetails>
                        Rule <code>{x.rule}</code>
                        {x.kind === "Exception" ? <>, files matching <code>{x.what}</code></> : <>: {x.what}</>}
                      </MoreDetails>
                    </td>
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
          <p>No organizations connected yet. Install the Voxium GitHub app on the account or organization you want to protect.</p>
          <p className="small">Already installed? Sign in to your company's GitHub login (SSO) first, then use Refresh from GitHub.</p>
          <a className="btn" href={installUrl}>Install the GitHub app</a>
        </Empty>
      )}

      {all.length > 6 && (
        <form method="get" action="/dashboard" className="dash-filter" role="search">
          <input type="search" name="q" defaultValue={q} placeholder="Find a repository" aria-label="Repository name" maxLength={100} />
          <select name="status" defaultValue={statusFilter} aria-label="Status">
            <option value="">Any status</option>
            <option value="active">Protected</option>
            <option value="setup_pr_open">Setting up</option>
            <option value="connected">Not set up</option>
          </select>
          <button type="submit" className="secondary">Search</button>
          {(q || statusFilter) && (
            <>
              <span className="muted small">
                {withRepos.reduce((n, w) => n + w.repos.filter(matches).length, 0)} of {all.length} shown
              </span>
              <a href="/dashboard">Show all</a>
            </>
          )}
        </form>
      )}

      {withRepos.map(({ org, repos: everyRepo }) => {
        const repos = everyRepo.filter(matches);
        if ((q || statusFilter) && !repos.length) return null;
        const canSetup = canManage(org.role);
        const manager = org.role === "owner" || org.role === "team_leader";
        /** The one next step for a repository: a short plain sentence and, when this person can take it, a button. */
        const next = (r: (typeof repos)[number]): { text: ReactNode; action: ReactNode } => {
          const canAct = canSetup && r.level !== "read";
          if (r.status === "active") return { text: "Voxium checks every pull request here.", action: null };
          if (r.status === "setup_pr_open")
            return {
              text: r.setup_pr_url ? (
                <>
                  Voxium starts checking once the <a href={r.setup_pr_url}>setup pull request</a> is merged.
                </>
              ) : (
                "Voxium starts checking once the setup pull request is merged."
              ),
              action: canAct ? (
                <a className="btn secondary" href={`/repos/${r.id}/setup`} title="Change the suggested rules in the setup pull request">
                  Review the setup
                </a>
              ) : null,
            };
          if (canAct)
            return {
              text: "Not checked yet.",
              action: (
                <form method="post" action={`/api/repos/${r.id}/setup/draft`}>
                  <button type="submit" title="Voxium suggests rules for you to review. Nothing changes in the repository yet.">Set up this repository</button>
                </form>
              ),
            };
          return { text: canSetup ? "You need write access to set it up." : "Ask an Owner or Team Leader to set it up.", action: null };
        };
        const featured = repos.filter((r) => r.status !== "connected");
        const rest = repos.filter((r) => r.status === "connected");
        return (
          <section key={org.id} className="dash-org" id={`org-${org.id}`}>
            <div className="dash-org-head">
              <h2>
                <span className="dash-org-av" aria-hidden="true">{org.account_login.slice(0, 1).toUpperCase()}</span>
                {org.account_login} <span className="badge">{ROLE[org.role] ?? org.role}</span>
              </h2>
              <nav className="dash-org-links" aria-label={`${org.account_login} pages`}>
                <a href={`/orgs/${org.id}/overview`}>Overview</a>
                {manager && <a href={`/orgs/${org.id}/rules`}>Organization rules</a>}
                {org.role === "owner" && <a href={`/orgs/${org.id}`}>People</a>}
                <a href={`/orgs/${org.id}/analytics`}>Insights</a>
                {org.role === "owner" && <a href={`/orgs/${org.id}/audit`}>Activity log</a>}
              </nav>
            </div>
            {repos.length === 0 ? (
              <Empty>
                <p>None of the repositories you can open here use Voxium yet.</p>
                <p className="small">An organization owner can give the Voxium app access to them on GitHub.</p>
              </Empty>
            ) : (
              <>
                {featured.length > 0 && (
                  <div className="dash-repos">
                    {featured.map((r) => {
                      const s = STATUS[r.status] ?? STATUS.connected;
                      const step = next(r);
                      return (
                        <article className={`dash-repo ${s.cls}`} key={r.id}>
                          <div className="dash-repo-top">
                            <span className="dash-repo-ic" aria-hidden="true">
                              <Icon name={r.status === "active" ? "shield" : "branch"} size={18} />
                            </span>
                            <div className="dash-repo-name">
                              <a href={`/repos/${r.id}`}>{r.full_name}</a>
                              <span>{LEVEL[r.level] ?? r.level}</span>
                            </div>
                          </div>
                          <div>
                            <span className={`badge ${s.cls}`}>{s.label}</span>
                            <p className="hint dash-repo-next">{step.text}</p>
                          </div>
                          <div className="dash-repo-foot">
                            {r.status === "active" ? <a href={`/repos/${r.id}`}>See its checks</a> : step.action}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
                {rest.length > 0 && (
                  <details className="dash-more" open={rest.length <= 12}>
                    <summary>
                      <span className="dash-sub">
                        Not set up yet <span>{rest.length}</span>
                      </span>
                      <span className="hint">{rest.length > 12 ? "Show them, or search above, to pick the next one to protect." : "Pick the next one to protect."}</span>
                    </summary>
                    <div className="dash-list">
                      {rest.map((r) => {
                        const step = next(r);
                        return (
                          <div className="dash-row" key={r.id}>
                            <span className="side-dot" aria-hidden="true" />
                            <a href={`/repos/${r.id}`} className="dash-row-name" title={`${r.full_name}: ${LEVEL[r.level] ?? r.level}`}>
                              {r.full_name.split("/")[1] ?? r.full_name}
                            </a>
                            {step.action ?? <span className="dash-row-level">{step.text}</span>}
                          </div>
                        );
                      })}
                    </div>
                  </details>
                )}
              </>
            )}
          </section>
        );
      })}
    </>
  );
}
