import { notFound, redirect } from "next/navigation";
import { canManage } from "@/lib/access";
import { currentUser } from "@/lib/auth";
import { DECISION_LABEL } from "@/lib/decisions";
import { openRepo } from "@/lib/open-repo";
import { snapshotData } from "@/lib/snapshot-view";
import { latestInference, latestOrgRuleSet, listAnalyses, listDecisions, newestSnapshots } from "@/lib/store";
import type { InferenceSummary, StoredOutcome } from "@/lib/analysis-types";
import { Empty, ErrorNotice, Notice, PageHeader, RepoTabs, Stat, StateBadge, TableWrap } from "@/components/ui";
import { listTokens } from "@/lib/api-tokens";
import { ADVISORY_MODEL } from "@/lib/advisory";

const STATUS: Record<string, { label: string; cls: string }> = {
  connected: { label: "Not set up", cls: "" },
  setup_pr_open: { label: "Setup PR open", cls: "warn" },
  active: { label: "Active", cls: "ok" },
};

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}

export default async function RepoPage({ params, searchParams }: Props) {
  if (!(await currentUser())) redirect("/api/auth/login");
  // Asks GitHub now. Results name files and rules, so they are only for people who can open the repo.
  const open = await openRepo((await params).id);
  if (!open) notFound();
  const { env, repo, role, level } = open;
  const { error } = await searchParams;

  const analyses = await listAnalyses(env.DB, repo.id);
  // Its own query, so it does not drop out of sight behind newer checks.
  const inference = await latestInference(env.DB, repo.id);
  const summary = inference ? (JSON.parse(inference.summary_json) as InferenceSummary) : null;
  const checks = analyses.filter((a) => a.kind === "pr_check");
  const manager = canManage(role) && level !== "read";
  const decisions = await listDecisions(env.DB, repo.github_repo_id);
  // Only managers see the tokens, and never more than their names and first characters.
  const tokens = manager ? await listTokens(env.DB, repo.id) : [];
  const nowSql = new Date().toISOString().replace("T", " ").slice(0, 19);
  const orgSet = await latestOrgRuleSet(env.DB, open.org.id);
  const latest = snapshotData((await newestSnapshots(env.DB, repo.id)).any);
  const today = new Date().toISOString().slice(0, 10);

  const status = STATUS[repo.status] ?? STATUS.connected;
  const active = repo.status === "active";
  const behind = !!orgSet && !!latest && (latest.orgVersion ?? 0) < orgSet.version;
  const failing = checks.filter((c) => (JSON.parse(c.summary_json) as StoredOutcome).state !== "success").length;

  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [repo.full_name]]}
        title={repo.full_name}
        meta={
          <>
            <span className={`badge ${status.cls}`}>{status.label}</span>
            <span>default branch <code>{repo.default_branch}</code></span>
            {latest && (latest.orgVersion !== null || orgSet) && (
              <span>
                Organization rules: {latest.orgVersion === null ? "not taken yet" : `version ${latest.orgVersion}`}
                {behind && <> <span className="badge warn">behind organization rules v{orgSet!.version}</span></>}
              </span>
            )}
          </>
        }
        actions={
          active ? (
            <a className="btn secondary" href={`/repos/${repo.id}/proposals#edit`}>Edit architecture</a>
          ) : manager ? (
            <a className="btn" href={`/repos/${repo.id}/setup`}>Review the setup</a>
          ) : null
        }
      />
      <RepoTabs id={repo.id} current="overview" active={active} manager={manager} />
      <ErrorNotice error={error} />

      {!active && (
        <Notice tone="info">
          Voxium is not set up on this repository yet.{" "}
          {manager ? "Review the inferred architecture, then open the setup pull request." : "An Owner or Team Leader with write access sets it up."}
          {repo.setup_pr_url && (
            <>
              {" "}Setup pull request: <a href={repo.setup_pr_url}>{repo.setup_pr_url}</a>
            </>
          )}
        </Notice>
      )}
      {active && repo.setup_pr_url && (
        <p className="muted small">
          Setup pull request: <a href={repo.setup_pr_url}>{repo.setup_pr_url}</a>
        </p>
      )}

      {latest && latest.overrides.length > 0 && (
        <div className="card">
          <h3>Overrides of organization rules</h3>
          {latest.overrides.map((o) => (
            <div key={o.rule}>
              <code>{o.rule}</code> is {o.action === "disable" ? "off" : "only a warning"} here until {o.expires} (owner {o.owner})
              {o.expires < today && <> <span className="badge bad">expired: the rule is enforced again</span></>}
            </div>
          ))}
        </div>
      )}

      <div className="stats">
        <Stat label="Pull requests checked" value={checks.length} />
        <Stat label="Checks not passing" value={failing} tone={failing ? "bad" : undefined} />
        <Stat label="Rule changes merged" value={decisions.length} />
        {summary ? <Stat label="Inference confidence" value={`${(summary.confidence * 100).toFixed(0)}%`} /> : <Stat label="Status" value={status.label} />}
      </div>

      <div className="repo-grid">
      <div>
      {summary && (
        <>
          <h2>Inferred architecture</h2>
          <p className="muted">
            Confidence {(summary.confidence * 100).toFixed(0)}% · {summary.files} files · {summary.existingViolations} existing violation(s) recorded as baseline
          </p>
          <div className="layers">
            {summary.layers.map((l, i) => (
              <div className="layer" key={l}>
                <strong>{i + 1}. {l}</strong> <span className="muted">{(summary.modules[l] ?? []).join(", ")}</span>
              </div>
            ))}
          </div>
          {summary.notes.map((n) => (
            <p className="muted small" key={n}>Note: {n}</p>
          ))}
        </>
      )}

      <h2>Recent pull request checks</h2>
      {checks.length === 0 && <Empty>No pull requests checked yet.</Empty>}
      {checks.map((c) => {
        const o = JSON.parse(c.summary_json) as StoredOutcome;
        return (
          <div className="card check-card" key={c.id}>
            <div className="row">
              <span>
                <a className="item-title" href={`/repos/${repo.id}/pulls/${c.pr_number}`}>PR #{c.pr_number}</a> <StateBadge state={o.state} />
              </span>
              <span className="muted small">{c.created_at}</span>
            </div>
            <div className="muted">{o.description}</div>
            {o.newViolations.map((v, i) => (
              <div className="violation" key={i}>
                <code>{v.ruleId}</code> {v.file}{v.line ? `:${v.line}` : ""}
                <div className="muted">{v.message}</div>
              </div>
            ))}
          </div>
        );
      })}

      </div>
      <div>
      {active && manager && (
        <div className="card row" id="regenerate">
          <div>
            <h3>Generated files</h3>
            <p className="muted small">
              CLAUDE.md, AGENTS.md, the Cursor rules and the other generated files follow the rules on the default branch through a pull request.
            </p>
          </div>
          <form method="post" action={`/api/repos/${repo.id}/regenerate`}>
            <button type="submit" className="secondary">Regenerate files</button>
          </form>
        </div>
      )}

      {manager && (
        <section className="card" id="advisory">
          <div className="row">
            <h3>Advisory review</h3>
            <span className={`badge ${repo.advisory_enabled === 1 ? "ok" : ""}`}>{repo.advisory_enabled === 1 ? "on" : "off"}</span>
          </div>
          <p className="muted small">
            Rules of type <code>advisory</code>, written in words, are checked by {ADVISORY_MODEL} on each pull request into {repo.default_branch}. It
            reports as the <code>voxium/advisory</code> status and a comment, never blocks, and never changes <code>voxium/rules</code>. Turning it on
            sends each pull request's diff (at most 60,000 characters) to Anthropic, the model's provider. Voxium stores none of it, and at most 50
            pull request commits are reviewed a day.
          </p>
          {!env.ANTHROPIC_API_KEY && <p className="muted small">This Voxium has no model key yet, so no review runs whatever is set here.</p>}
          <form method="post" action={`/api/repos/${repo.id}/advisory`}>
            <input type="hidden" name="action" value={repo.advisory_enabled === 1 ? "off" : "on"} />
            <button type="submit" className={repo.advisory_enabled === 1 ? "secondary" : undefined}>
              {repo.advisory_enabled === 1 ? "Turn the advisory review off" : "Turn the advisory review on"}
            </button>
          </form>
        </section>
      )}

      {manager && (
        <section className="card" id="tokens">
          <h3>Tokens for agents and CI</h3>
          <p className="muted small">
            A token lets <code>voxium report</code> send what coding agents did through the Voxium MCP server: which tools a session called, never
            files or code. It cannot read code, change rules or approve anything, and it runs out.
          </p>
          {tokens.length > 0 && (
            <TableWrap>
              <table>
                <thead><tr><th>Name</th><th>Token</th><th>Made by</th><th>Last used</th><th>Runs out</th><th></th></tr></thead>
                <tbody>
                  {tokens.map((t) => {
                    const dead = t.revoked_at !== null || t.expires_at <= nowSql;
                    return (
                      <tr key={t.id}>
                        <td>{t.name}</td>
                        <td><code>{t.prefix}…</code></td>
                        <td className="muted">{t.login ?? "someone who left"}</td>
                        <td className="muted">{t.last_used_at ?? "never"}</td>
                        <td>{t.revoked_at ? <span className="badge">revoked</span> : dead ? <span className="badge bad">expired</span> : t.expires_at.slice(0, 10)}</td>
                        <td>
                          {!dead && (
                            <form method="post" action={`/api/repos/${repo.id}/tokens`}>
                              <input type="hidden" name="action" value="revoke" />
                              <input type="hidden" name="token" value={t.id} />
                              <button type="submit" className="danger">Revoke</button>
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

      <div className="row">
        <h2>Decision log</h2>
        {decisions.length > 0 && manager && (
          <form method="post" action={`/api/repos/${repo.id}/decisions`}>
            <button type="submit" className="secondary">Add to the repository</button>
          </form>
        )}
      </div>
      {decisions.length === 0 && <Empty>No changes to the rules have been merged yet.</Empty>}
      <ol className="timeline">
      {decisions.map((d) => (
        <li key={d.pr_number} className={d.kind === "unapproved" ? "bad" : "ok"}>
        <div className="card">
          <div className="row">
            <span>
              <a className="item-title" href={`https://github.com/${repo.full_name}/pull/${d.pr_number}`}>#{d.pr_number}</a> {d.title}{" "}
              <span className={`badge ${d.kind === "unapproved" ? "bad" : "ok"}`}>{DECISION_LABEL[d.kind]}</span>
            </span>
            <span className="muted small">{d.merged_at}</span>
          </div>
          <ul className="changes">
            {d.changes.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
          {d.reason && <p className="prewrap">{d.reason}</p>}
          <div className="muted small">
            {d.approved_by && `Approved by ${d.approved_by}. `}
            {d.merged_by && `Merged by ${d.merged_by}.`}
            {/* After a change to the rules the agent files may tell the old ones until they are regenerated. */}
            {d.kind !== "setup" && active && manager && (
              <>
                {" "}
                <a href="#regenerate">Regenerate the generated files</a> if this pull request did not.
              </>
            )}
          </div>
        </div>
        </li>
      ))}
      </ol>
      </div>
      </div>
    </>
  );
}
