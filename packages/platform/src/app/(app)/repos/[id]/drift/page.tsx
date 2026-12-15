import { notFound, redirect } from "next/navigation";
import { canManage } from "@/lib/access";
import { currentUser } from "@/lib/auth";
import { repoHealth, scoreHistory } from "@/lib/health-store";
import { openRepo } from "@/lib/open-repo";
import { MAX_FILE_CHARS, MAX_FILES, MAX_PAYDOWN } from "@/lib/paydown";
import { polyline, snapshotData } from "@/lib/snapshot-view";
import { blockedPerWeek, listSnapshots, newestSnapshots } from "@/lib/store";
import { agentSummary } from "@/lib/api-tokens";
import { HealthCard } from "@/components/health";
import { Empty, ErrorNotice, Notice, PageHeader, RepoTabs, Stat, TableWrap } from "@/components/ui";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}

const W = 640;
const H = 180;

/** Drift of a repo over time: accepted debt and new violations on the default branch, debt by rule and module, exceptions. */
export default async function DriftPage({ params, searchParams }: Props) {
  if (!(await currentUser())) redirect("/signin");
  const open = await openRepo((await params).id);
  if (!open) notFound();
  const { env, repo, role, level } = open;
  const { error } = await searchParams;
  const rows = await listSnapshots(env.DB, repo.id);
  const health = (await repoHealth(env.DB, [repo.id])).get(repo.id);
  const weeks = await blockedPerWeek(env.DB, repo.id);
  const manager = canManage(role) && level !== "read";

  // An incomplete snapshot could say zero for what it did not read, so it is never part of the trend.
  const trend = rows.filter((r) => r.complete === 1);
  const max = Math.max(1, ...trend.map((r) => Math.max(r.baseline_count, r.new_count)));
  const newest = await newestSnapshots(env.DB, repo.id);
  const latest = snapshotData(newest.complete ?? newest.any);
  const today = new Date().toISOString().slice(0, 10);

  const counts = newest.complete;
  const agents = await agentSummary(env.DB, repo.id, { days: 30 });
  const first = trend[0];
  const lastOne = trend.at(-1);
  // The story of the page: where the known issues went, from the first complete analysis to the newest.
  const story =
    first && lastOne && trend.length >= 2
      ? lastOne.baseline_count < first.baseline_count
        ? `Known issues went down from ${first.baseline_count} to ${lastOne.baseline_count} since ${first.created_at.slice(0, 10)}.`
        : lastOne.baseline_count > first.baseline_count
          ? `Known issues went up from ${first.baseline_count} to ${lastOne.baseline_count} since ${first.created_at.slice(0, 10)}.`
          : lastOne.baseline_count === 0
            ? `No known issues since ${first.created_at.slice(0, 10)}.`
            : `Known issues stayed at ${lastOne.baseline_count} since ${first.created_at.slice(0, 10)}.`
      : null;

  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [repo.full_name, `/repos/${repo.id}`], ["Trend"]]}
        title="Trend"
        lead="See whether known issues on your main branch are going down over time."
        actions={
          manager && (
            <form method="post" action={`/api/repos/${repo.id}/snapshot`}>
              <button type="submit" className="secondary">Analyse the main branch now</button>
            </form>
          )
        }
      />
      <RepoTabs id={repo.id} current="drift" active={repo.status === "active"} manager={manager} />
      <ErrorNotice error={error} />
      {health && <HealthCard repoId={repo.id} of={health} manager={manager} history={scoreHistory(rows)} />}

      {rows.length === 0 ? (
        <Empty>
          No analysis yet. Voxium analyses the main branch after each merged pull request{manager ? ", or now with the button above" : ""}.
        </Empty>
      ) : (
        <>
          {story && <h2>{story}</h2>}
          {trend.length < 2 ? (
            <Empty>No trend yet. It needs two complete analyses of the main branch, one after each merged pull request.</Empty>
          ) : (
            <div className="figure">
              <svg role="img" aria-labelledby="trend-title" viewBox={`-40 -10 ${W + 60} ${H + 40}`} width="100%" style={{ maxWidth: W + 60 }}>
                {/* One string: React leaves a title with several children empty. */}
                <title id="trend-title">
                  {`Known issues went from ${trend[0].baseline_count} to ${trend.at(-1)!.baseline_count}, and new rule breaks from ${trend[0].new_count} to ${trend.at(-1)!.new_count}, over ${trend.length} analyses.`}
                </title>
                <line x1={0} y1={H} x2={W} y2={H} stroke="var(--line)" />
                <line x1={0} y1={0} x2={0} y2={H} stroke="var(--line)" />
                <line x1={0} y1={H / 2} x2={W} y2={H / 2} stroke="var(--line)" strokeDasharray="2 4" />
                <text x={-8} y={4} textAnchor="end" fill="var(--muted)" fontSize={11}>{max}</text>
                <text x={-8} y={H} textAnchor="end" fill="var(--muted)" fontSize={11}>0</text>
                <polyline points={polyline(trend.map((r) => r.baseline_count), W, H, max)} fill="none" stroke="var(--accent)" strokeWidth={2.5} strokeLinejoin="round" />
                <polyline points={polyline(trend.map((r) => r.new_count), W, H, max)} fill="none" stroke="var(--bad)" strokeWidth={2.5} strokeDasharray="6 4" strokeLinejoin="round" />
                <text x={0} y={H + 24} fill="var(--accent)" fontSize={12}>── known issues</text>
                <text x={160} y={H + 24} fill="var(--bad)" fontSize={12}>- - new rule breaks</text>
              </svg>
            </div>
          )}

          {counts && (
            <>
              <div className="stats">
                <Stat label="Known issues" value={counts.baseline_count} />
                <Stat label="New rule breaks" value={counts.new_count} tone={counts.new_count > 0 ? "bad" : "ok"} />
                <Stat label="Covered by exceptions" value={counts.excepted_count} />
                <Stat label="Warnings" value={counts.warn_count} />
              </div>
              <p className="muted small">
                Known issues were there before; they don&apos;t block anyone. New rule breaks got past the Voxium check, for example in a pull request
                merged without it.
              </p>
              <p className="muted small">
                Last analysed on {counts.created_at} (<code>{counts.commit_sha.slice(0, 7)}</code>).{" "}
                <a href={`/api/repos/${repo.id}/drift-csv`}>Download the history as CSV</a>
              </p>
            </>
          )}

          {manager && repo.status === "active" && (
            <section className="card row" id="fix">
              <div>
                <h3>Let Voxium fix some rule breaks</h3>
                <p className="muted small">
                  Some files reach into another area instead of going through its front door. Voxium can open one pull request that fixes these.
                </p>
                <details className="viz-table">
                  <summary>Technical details</summary>
                  <p className="muted small">
                    Each import that skips a module&apos;s entry is pointed at the entry its public API rule names, for new rule breaks and known issues
                    alike. Only the quoted name changes; your tests decide whether the entry exports what is used.
                  </p>
                </details>
              </div>
              <form method="post" action={`/api/repos/${repo.id}/fix-imports`}>
                <button type="submit" className="secondary">Open a pull request with the fixes</button>
              </form>
            </section>
          )}

          {manager && repo.status === "active" && latest && latest.rules.some((r) => r.baseline > 0) && (
            <section className="card" id="paydown">
              <h3>Pay down known issues with AI</h3>
              <p className="muted small">
                Choose rules with known issues. Voxium asks an AI model to fix up to {MAX_PAYDOWN} of them, checks every change by your rules, and opens one
                pull request with the changes that hold up. Nothing is merged without you. It takes a minute or two.
              </p>
              <details className="viz-table">
                <summary>Technical details</summary>
                <p className="muted small">
                  The files with those known issues (up to {MAX_FILES}, each under {MAX_FILE_CHARS.toLocaleString("en-US")} characters) are sent to the model with
                  the rules concerned. Its edits may only touch those files. Voxium checks the whole default branch again with them and keeps a file&apos;s
                  changes only when they remove a known issue, break no rule, and leave the code readable, then takes the paid issues out of the baseline.
                  It does not build or run the code: your tests do. Team plan; each run counts as an AI review.
                </p>
              </details>
              <form method="post" action={`/api/repos/${repo.id}/paydown`} className="stack">
                <fieldset>
                  <legend className="small">Rules with known issues</legend>
                  {latest.rules
                    .filter((r) => r.baseline > 0)
                    .map((r) => (
                      <label key={r.id} className="small">
                        <input type="checkbox" name="rule" value={r.id} /> <code>{r.id}</code> <span className="muted">{r.type}, {r.baseline} known</span>
                      </label>
                    ))}
                </fieldset>
                <button type="submit" className="secondary">Plan fixes and open a pull request</button>
              </form>
            </section>
          )}

          <h2 id="analyses">Every analysis</h2>
          <TableWrap>
            <table>
              <thead>
                <tr><th>Date</th><th className="num">Health score</th><th className="num">Known issues</th><th className="num">New rule breaks</th><th className="num">Covered by exceptions</th><th className="num">Warnings</th><th>Commit</th></tr>
              </thead>
              <tbody>
                {[...rows].reverse().slice(0, 50).map((r) => (
                  <tr key={r.id}>
                    <td className="muted">{r.created_at}</td>
                    <td className="num">{r.score ?? <span className="muted">-</span>}</td>
                    {r.complete === 1 ? (
                      <>
                        <td className="num">{r.baseline_count}</td><td className="num">{r.new_count}</td><td className="num">{r.excepted_count}</td><td className="num">{r.warn_count}</td>
                      </>
                    ) : (
                      <td colSpan={4}><span className="badge warn">incomplete</span> some code could not be read, so the numbers are not known</td>
                    )}
                    <td><code className="muted">{r.commit_sha.slice(0, 7)}</code></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </>
      )}

      {latest && (
        <>
          <h2 id="by-rule">Known issues by rule</h2>
          {!newest.complete && <Notice tone="warn"><span className="badge warn">incomplete</span> From an analysis that could not read all of the code.</Notice>}
          <TableWrap>
            <table>
              <thead><tr><th>Rule</th><th className="num">Known issues</th><th className="num">New rule breaks</th><th className="num">Covered by exceptions</th><th className="num">Warnings</th></tr></thead>
              <tbody>
                {latest.rules.map((r) => (
                  <tr key={r.id}><td><code>{r.id}</code> <span className="muted small">{r.type}</span></td><td className="num">{r.baseline}</td><td className="num">{r.new}</td><td className="num">{r.excepted}</td><td className="num">{r.warn}</td></tr>
                ))}
              </tbody>
            </table>
          </TableWrap>

          <h2>Known issues by area of your code</h2>
          <TableWrap>
            <table>
              <thead><tr><th>Area (module)</th><th className="num">Files</th><th className="num">Known issues</th></tr></thead>
              <tbody>
                {latest.modules.map((m) => (
                  <tr key={m.name}><td><code>{m.name}</code></td><td className="num">{m.files}</td><td className="num">{m.debt}</td></tr>
                ))}
              </tbody>
            </table>
          </TableWrap>

          <h2 id="exceptions">Exceptions</h2>
          <p className="muted small">An exception switches a rule off for some files until a date.</p>
          {latest.exceptions.length === 0 ? (
            <Empty>No exceptions. Every rule applies to every file.</Empty>
          ) : (
            <TableWrap>
              <table>
                <thead><tr><th>Ends</th><th>Rule</th><th>Files</th><th>Owner</th></tr></thead>
                <tbody>
                  {latest.exceptions.map((e, i) => (
                    <tr key={i}>
                      <td>{e.expires < today ? <span className="badge bad">Ended</span> : <span className="badge">Until</span>} {e.expires}</td>
                      <td><code>{e.rule}</code></td>
                      <td>{e.file}</td>
                      <td className="muted">{e.owner}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </>
      )}

      <h2>Coding agents</h2>
      {agents.sessions === 0 ? (
        <Empty>
          No coding agents have reported in the last 30 days.{" "}
          <details className="more">
            <summary>How to see them here</summary>
            Run <code>voxium report</code> with a token for this repository, from a pre-commit hook or CI.
          </details>
        </Empty>
      ) : (
        <div className="stats">
          <Stat label="Agent sessions, last 30 days" value={agents.sessions} />
          <Stat label="Looked at the rules" value={`${Math.round((agents.checked / agents.sessions) * 100)}%`} tone={agents.checked === agents.sessions ? "ok" : undefined} />
          <Stat label="Did not look" value={agents.sessions - agents.checked} tone={agents.sessions - agents.checked > 0 ? "bad" : undefined} />
        </div>
      )}
      <p className="muted small">
        A session counts when the agent asked Voxium about the rules. Voxium can&apos;t see what the agent writes.{" "}
        <a href={`/repos/${repo.id}/agents`}>See which agents open pull requests that break the rules</a>
      </p>
      <details className="viz-table">
        <summary>Technical details</summary>
        <p className="muted small">
          A session checked the rules when the agent called <code>get_rules_for_path</code>, <code>check_import</code> or <code>check_change</code>.
        </p>
      </details>

      <h2>Pull requests blocked, by week</h2>
      {weeks.length === 0 ? (
        <Empty>No pull request has been blocked yet.</Empty>
      ) : (
        <TableWrap>
          <table>
            <thead><tr><th>Week</th><th className="num">Pull requests blocked</th></tr></thead>
            <tbody>{weeks.map((w) => <tr key={w.week}><td>{weekLabel(w.week)}</td><td className="num">{w.pulls}</td></tr>)}</tbody>
          </table>
        </TableWrap>
      )}
    </>
  );
}

/** "2026-47" (a year and SQLite's %W week: week 1 starts on the year's first Monday) as "Week of 23 Nov 2026". */
function weekLabel(week: string): string {
  const m = /^(\d{4})-(\d{1,2})$/.exec(week);
  if (!m) return week;
  const year = Number(m[1]);
  const n = Number(m[2]);
  const jan1 = new Date(Date.UTC(year, 0, 1));
  const firstMonday = new Date(jan1.getTime() + ((8 - jan1.getUTCDay()) % 7) * 86400000);
  const start = n === 0 ? jan1 : new Date(firstMonday.getTime() + (n - 1) * 7 * 86400000);
  return `Week of ${start.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`;
}
