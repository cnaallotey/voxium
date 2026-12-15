import { notFound, redirect } from "next/navigation";
import { canManage } from "@/lib/access";
import { currentUser } from "@/lib/auth";
import { ADVISORY_MODEL } from "@/lib/advisory";
import { FIXES_MODEL } from "@/lib/ai-fixes";
import { listTokens } from "@/lib/api-tokens";
import { getBadge } from "@/lib/health-badge";
import { repoHealth } from "@/lib/health-store";
import { openRepo } from "@/lib/open-repo";
import { snapshotData } from "@/lib/snapshot-view";
import { latestOrgRuleSet, newestSnapshots } from "@/lib/store";
import { BadgeCard } from "@/components/health";
import { ErrorNotice, Notice, PageHeader, RepoTabs, TableWrap } from "@/components/ui";
import { RepoTicketsCard, trackerView, type TicketFlash } from "@/components/ticket-settings";
import { getTarget, listLinks, listTrackers } from "@/lib/ticket-store";

export const dynamic = "force-dynamic";

const STATUS: Record<string, string> = { connected: "Not set up", setup_pr_open: "Setting up", active: "Protected" };

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string } & TicketFlash>;
}

/**
 * A repository's settings: what Voxium knows of it, what GitHub has to require for the check to bind, and for an Owner
 * or Team Leader with write access the advisory review, the tokens and the generated files. Each form's route asks
 * GitHub again; what this page shows to whom only follows the role on record.
 */
export default async function RepoSettingsPage({ params, searchParams }: Props) {
  if (!(await currentUser())) redirect("/signin");
  const open = await openRepo((await params).id);
  if (!open) notFound();
  const { env, repo, role, level } = open;
  const { error, ...flash } = await searchParams;
  const manager = canManage(role) && level !== "read";
  const active = repo.status === "active";
  const tokens = manager ? await listTokens(env.DB, repo.id) : [];
  const nowSql = new Date().toISOString().replace("T", " ").slice(0, 19);
  const orgSet = await latestOrgRuleSet(env.DB, open.org.id);
  const latest = snapshotData((await newestSnapshots(env.DB, repo.id)).any);
  const advisoryOn = repo.advisory_enabled === 1;
  const fixesOn = repo.ai_fixes_enabled === 1;
  const github = `https://github.com/${repo.full_name}`;
  const trackers = (await listTrackers(env.DB, open.org.id)).map(trackerView);
  const ticketTarget = await getTarget(env.DB, repo.id);
  const ticketLinks = await listLinks(env.DB, repo.id);
  const badge = await getBadge(env.DB, repo.id);
  const health = (await repoHealth(env.DB, [repo.id])).get(repo.id);

  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [repo.full_name, `/repos/${repo.id}`], ["Settings"]]}
        title="Settings"
        lead="Choose how Voxium works on this repository."
      />
      <RepoTabs id={repo.id} current="settings" active={active} manager={manager} />
      <ErrorNotice error={error} />
      {!manager && (
        <Notice tone="info">Only an Owner or Team Leader with write access can change these. You can see what is set.</Notice>
      )}

      <section className="card settings-card" id="details">
        <h3>Repository</h3>
        <dl className="kv">
          <dt>Name</dt>
          <dd>
            <a href={github}>{repo.full_name}</a>
          </dd>
          <dt>Visibility</dt>
          <dd>{repo.is_private ? "Private" : "Public"}</dd>
          <dt>Main branch</dt>
          <dd>
            <code>{repo.default_branch}</code>
          </dd>
          <dt>Voxium</dt>
          <dd>
            {STATUS[repo.status] ?? STATUS.connected}
            {repo.setup_pr_url && (
              <>
                {" · "}
                <a href={repo.setup_pr_url}>setup pull request</a>
              </>
            )}
          </dd>
          <dt>Organization rules</dt>
          <dd>
            {latest?.orgVersion != null ? `version ${latest.orgVersion}` : orgSet ? "not added yet" : "none for this organization"}
            {orgSet && latest?.orgVersion != null && latest.orgVersion < orgSet.version && (
              <> <span className="badge warn">newer version {orgSet.version} available</span></>
            )}
          </dd>
          <dt>Your access</dt>
          <dd>
            {role.replace("_", " ")}, {level} access on GitHub
          </dd>
        </dl>
      </section>

      <section className="card settings-card" id="protection">
        <h3>Make GitHub require the Voxium check</h3>
        <p className="muted small">Without this, a failing check warns but does not stop merging. Voxium cannot turn it on for you.</p>
        <ol className="steps-list">
          <li>
            In GitHub, open the branch protection for <code>{repo.default_branch}</code>.
          </li>
          <li>
            Require the Voxium check (<code>voxium/rules</code>) <strong>with the Voxium app as its source</strong>, so nobody can fake it.
          </li>
          <li>Require branches to be up to date before merging.</li>
          <li>
            Require review from code owners: copy <code>voxium/CODEOWNERS.suggested</code> to <code>.github/CODEOWNERS</code>.
          </li>
        </ol>
        {manager && (
          <a className="btn secondary" href={`${github}/settings/branches`}>
            Open branch protection on GitHub
          </a>
        )}
      </section>

      <section className="card settings-card" id="advisory">
        <div className="row">
          <h3>Advisory review (AI)</h3>
          <span className={`badge ${advisoryOn ? "ok" : ""}`}>{advisoryOn ? "On" : "Off"}</span>
        </div>
        <p className="muted small">
          An AI reads each pull request against the rules you wrote in words. It comments but never blocks.
        </p>
        <p className="muted small">
          Turning it on sends each pull request&apos;s changes (up to 60,000 characters) to Anthropic, the AI provider. Voxium stores none of it.
        </p>
        {!env.ANTHROPIC_API_KEY && <p className="muted small">This Voxium has no AI key yet, so no review runs, whatever is set here.</p>}
        {manager && (
          <form method="post" action={`/api/repos/${repo.id}/advisory`}>
            <input type="hidden" name="action" value={advisoryOn ? "off" : "on"} />
            <button type="submit" className={advisoryOn ? "secondary" : undefined}>
              {advisoryOn ? "Turn the advisory review off" : "Turn the advisory review on"}
            </button>
          </form>
        )}
        <details className="small">
          <summary>Technical details</summary>
          <p className="muted">
            Rules of type <code>advisory</code> are checked by {ADVISORY_MODEL} on each pull request into {repo.default_branch}. It reports as the{" "}
            <code>voxium/advisory</code> status and a comment, and never changes <code>voxium/rules</code>. At most 50 pull request commits are
            reviewed a day. <a href="/docs/advisory-review">How it works</a>
          </p>
        </details>
      </section>

      <section className="card settings-card" id="ai-fixes">
        <div className="row">
          <h3>Fix suggestions (AI)</h3>
          <span className={`badge ${fixesOn ? "ok" : ""}`}>{fixesOn ? "On" : "Off"}</span>
        </div>
        <p className="muted small">
          When a pull request breaks a rule, an AI suggests how to fix each break in a comment. It never changes the check&apos;s result.
        </p>
        <p className="muted small">
          Turning it on sends the changes to the files that break a rule (up to 40,000 characters) and the rules they break to Anthropic. Voxium
          stores none of it. Each run counts as one of your plan&apos;s AI reviews.
        </p>
        {!env.ANTHROPIC_API_KEY && <p className="muted small">This Voxium has no AI key yet, so no suggestions are made, whatever is set here.</p>}
        {manager && (
          <form method="post" action={`/api/repos/${repo.id}/advisory`}>
            <input type="hidden" name="feature" value="fixes" />
            <input type="hidden" name="action" value={fixesOn ? "off" : "on"} />
            <button type="submit" className={fixesOn ? "secondary" : undefined}>
              {fixesOn ? "Turn fix suggestions off" : "Turn fix suggestions on"}
            </button>
          </form>
        )}
        <details className="small">
          <summary>Technical details</summary>
          <p className="muted">
            For up to 6 new blocking violations a commit, on pull requests into {repo.default_branch}, {FIXES_MODEL} suggests a fix in one comment that
            is edited on each push. At most 50 commits a day. GitHub only for now. <a href="/docs/advisory-review">How it works</a>
          </p>
        </details>
      </section>

      <RepoTicketsCard repoId={repo.id} orgId={open.org.id} trackers={trackers} target={ticketTarget} links={ticketLinks} manager={manager} flash={flash} />

      {health && <BadgeCard repoId={repo.id} appUrl={env.APP_URL} badge={badge} health={health.health} manager={manager} />}

      {manager && (
        <section className="card settings-card" id="tokens">
          <h3>Access tokens for agents and CI</h3>
          <p className="muted small">
            A token lets coding agents report what they did. It cannot read code, change rules or approve anything, and it expires.
          </p>
          {tokens.length > 0 && (
            <TableWrap>
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Token</th>
                    <th>Allows</th>
                    <th>Created by</th>
                    <th>Last used</th>
                    <th>Expires</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {tokens.map((t) => {
                    const dead = t.revoked_at !== null || t.expires_at <= nowSql;
                    return (
                      <tr key={t.id}>
                        <td>{t.name}</td>
                        <td>
                          <code>{t.prefix}…</code>
                        </td>
                        <td className="muted">{t.mcp === 1 ? "report, MCP" : "report"}</td>
                        <td className="muted">{t.login ?? "someone who left"}</td>
                        <td className="muted">{t.last_used_at ?? "never"}</td>
                        <td>
                          {t.revoked_at ? <span className="badge">Revoked</span> : dead ? <span className="badge bad">Expired</span> : t.expires_at.slice(0, 10)}
                        </td>
                        <td>
                          {!dead && (
                            <form method="post" action={`/api/repos/${repo.id}/tokens`}>
                              <input type="hidden" name="action" value="revoke" />
                              <input type="hidden" name="token" value={t.id} />
                              <button type="submit" className="danger">
                                Revoke
                              </button>
                            </form>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableWrap>
          )}
          <form method="post" action={`/api/repos/${repo.id}/tokens`} className="form-actions">
            <input type="hidden" name="action" value="create" />
            <input type="text" name="name" required minLength={2} maxLength={60} placeholder="Name, such as GitHub Actions" aria-label="Token name" />
            <select name="days" defaultValue="90" aria-label="Expires after">
              <option value="30">30 days</option>
              <option value="90">90 days</option>
              <option value="365">1 year</option>
            </select>
            <label className="check">
              <input type="checkbox" name="mcp" /> Also let cloud agents read the rules (hosted MCP server)
            </label>
            <button type="submit">Create token</button>
          </form>
          <details className="small">
            <summary>Technical details</summary>
            <p className="muted">
              A token lets <code>voxium report</code> send what coding agents did through the Voxium MCP server: which tools a session called, never
              files or code. <a href="/docs/agents#report">How to use one</a>
            </p>
            <p className="muted">
              With <strong>the hosted MCP server</strong>, a cloud agent can also use it at <code>{`${env.APP_URL}/api/mcp`}</code> to read the rules
              and check imports and planned changes against {repo.default_branch}. It answers with rules, module names and rule breaks, never with code,
              and it still cannot write anything. <a href="/docs/agents#hosted">How to connect</a>
            </p>
          </details>
        </section>
      )}

      {active && manager && (
        <section className="card settings-card" id="regenerate">
          <div>
            <h3>Agent files</h3>
            <p className="muted small">
              These files tell coding agents your rules. Voxium updates them through a pull request. It never changes the rules or the known issues.
            </p>
            <details className="small">
              <summary>Technical details</summary>
              <p className="muted">
                CLAUDE.md, AGENTS.md, the Cursor rules and the other generated files follow the rules on {repo.default_branch}, through a pull request
                on <code>voxium/sync</code>.
              </p>
            </details>
          </div>
          <form method="post" action={`/api/repos/${repo.id}/regenerate`} className="form-actions">
            <button type="submit" className="secondary">
              Update the agent files
            </button>
          </form>
        </section>
      )}
    </>
  );
}
