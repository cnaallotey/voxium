import { notFound, redirect } from "next/navigation";
import { canManage } from "@/lib/access";
import { currentUser } from "@/lib/auth";
import { ADVISORY_MODEL } from "@/lib/advisory";
import { listTokens } from "@/lib/api-tokens";
import { openRepo } from "@/lib/open-repo";
import { snapshotData } from "@/lib/snapshot-view";
import { latestOrgRuleSet, newestSnapshots } from "@/lib/store";
import { ErrorNotice, Notice, PageHeader, RepoTabs, TableWrap } from "@/components/ui";

export const dynamic = "force-dynamic";

const STATUS: Record<string, string> = { connected: "Not set up", setup_pr_open: "Setup pull request open", active: "Active" };

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}

/**
 * A repository's settings: what Voxium knows of it, what GitHub has to require for the check to bind, and for an Owner
 * or Team Leader with write access the advisory review, the tokens and the generated files. Each form's route asks
 * GitHub again; what this page shows to whom only follows the role on record.
 */
export default async function RepoSettingsPage({ params, searchParams }: Props) {
  if (!(await currentUser())) redirect("/api/auth/login");
  const open = await openRepo((await params).id);
  if (!open) notFound();
  const { env, repo, role, level } = open;
  const { error } = await searchParams;
  const manager = canManage(role) && level !== "read";
  const active = repo.status === "active";
  const tokens = manager ? await listTokens(env.DB, repo.id) : [];
  const nowSql = new Date().toISOString().replace("T", " ").slice(0, 19);
  const orgSet = await latestOrgRuleSet(env.DB, open.org.id);
  const latest = snapshotData((await newestSnapshots(env.DB, repo.id)).any);
  const advisoryOn = repo.advisory_enabled === 1;
  const github = `https://github.com/${repo.full_name}`;

  return (
    <>
      <PageHeader crumbs={[["Dashboard", "/dashboard"], [repo.full_name, `/repos/${repo.id}`], ["Settings"]]} title="Settings" />
      <RepoTabs id={repo.id} current="settings" active={active} manager={manager} />
      <ErrorNotice error={error} />
      {!manager && (
        <Notice tone="info">These settings are changed by an Owner or Team Leader with write access. You see what is set.</Notice>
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
          <dt>Default branch</dt>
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
            {latest?.orgVersion != null ? `version ${latest.orgVersion}` : orgSet ? "not taken yet" : "none for this organization"}
            {orgSet && latest?.orgVersion != null && latest.orgVersion < orgSet.version && <> <span className="badge warn">behind v{orgSet.version}</span></>}
          </dd>
          <dt>Your access</dt>
          <dd>
            {role.replace("_", " ")}, {level} access on GitHub
          </dd>
        </dl>
      </section>

      <section className="card settings-card" id="protection">
        <h3>Make the check binding</h3>
        <p className="muted small">Voxium cannot change these for you. In GitHub, under the branch protection of {repo.default_branch}:</p>
        <ol className="steps-list">
          <li>
            Require the <code>voxium/rules</code> status, <strong>with the Voxium app as its source</strong>, so nobody who can push can post it.
          </li>
          <li>Require branches to be up to date before merging.</li>
          <li>
            Copy <code>voxium/CODEOWNERS.suggested</code> into <code>.github/CODEOWNERS</code> and require review from code owners.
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
          <h3>Advisory review</h3>
          <span className={`badge ${advisoryOn ? "ok" : ""}`}>{advisoryOn ? "on" : "off"}</span>
        </div>
        <p className="muted small">
          Rules of type <code>advisory</code>, written in words, are checked by {ADVISORY_MODEL} on each pull request into {repo.default_branch}. It
          reports as the <code>voxium/advisory</code> status and a comment, never blocks, and never changes <code>voxium/rules</code>. Turning it on
          sends each pull request's diff (at most 60,000 characters) to Anthropic, the model's provider. Voxium stores none of it, and at most 50 pull
          request commits are reviewed a day. <a href="/docs/advisory-review">How it works</a>
        </p>
        {!env.ANTHROPIC_API_KEY && <p className="muted small">This Voxium has no model key yet, so no review runs whatever is set here.</p>}
        {manager && (
          <form method="post" action={`/api/repos/${repo.id}/advisory`}>
            <input type="hidden" name="action" value={advisoryOn ? "off" : "on"} />
            <button type="submit" className={advisoryOn ? "secondary" : undefined}>
              {advisoryOn ? "Turn the advisory review off" : "Turn the advisory review on"}
            </button>
          </form>
        )}
      </section>

      {manager && (
        <section className="card settings-card" id="tokens">
          <h3>Tokens for agents and CI</h3>
          <p className="muted small">
            A token lets <code>voxium report</code> send what coding agents did through the Voxium MCP server: which tools a session called, never files
            or code. It cannot read code, change rules or approve anything, and it runs out. <a href="/docs/agents#report">How to use one</a>
          </p>
          {tokens.length > 0 && (
            <TableWrap>
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Token</th>
                    <th>Made by</th>
                    <th>Last used</th>
                    <th>Runs out</th>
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
                        <td className="muted">{t.login ?? "someone who left"}</td>
                        <td className="muted">{t.last_used_at ?? "never"}</td>
                        <td>
                          {t.revoked_at ? <span className="badge">revoked</span> : dead ? <span className="badge bad">expired</span> : t.expires_at.slice(0, 10)}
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
            <select name="days" defaultValue="90" aria-label="Runs out after">
              <option value="30">30 days</option>
              <option value="90">90 days</option>
              <option value="365">1 year</option>
            </select>
            <button type="submit">Create token</button>
          </form>
        </section>
      )}

      {active && manager && (
        <section className="card settings-card row" id="regenerate">
          <div>
            <h3>Generated files</h3>
            <p className="muted small">
              CLAUDE.md, AGENTS.md, the Cursor rules and the other generated files follow the rules on the default branch through a pull request on{" "}
              <code>voxium/sync</code>. It never rewrites the architecture or the baseline.
            </p>
          </div>
          <form method="post" action={`/api/repos/${repo.id}/regenerate`}>
            <button type="submit" className="secondary">
              Regenerate files
            </button>
          </form>
        </section>
      )}
    </>
  );
}
