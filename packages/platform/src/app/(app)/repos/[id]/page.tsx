import { checkInWords } from "@/lib/check-words";
import type { ReactNode } from "react";
import { notFound, redirect } from "next/navigation";
import { canManage } from "@/lib/access";
import { currentUser } from "@/lib/auth";
import { DECISION_LABEL } from "@/lib/decisions";
import { repoHealth } from "@/lib/health-store";
import { openRepo } from "@/lib/open-repo";
import { snapshotData } from "@/lib/snapshot-view";
import { latestInference, latestOrgRuleSet, listAnalyses, listDecisions, newestSnapshots } from "@/lib/store";
import type { InferenceSummary, StoredOutcome } from "@/lib/analysis-types";
import { HealthCard } from "@/components/health";
import { Empty, ErrorNotice, PageHeader, RepoTabs, Section, Stat } from "@/components/ui";

const STATUS: Record<string, { label: string; cls: string }> = {
  connected: { label: "Not set up", cls: "" },
  setup_pr_open: { label: "Setting up", cls: "warn" },
  active: { label: "Protected", cls: "ok" },
};

/** A check's result in words, not only in colour. */
const RESULT: Record<string, { label: string; cls: string }> = {
  success: { label: "Passed", cls: "ok" },
  failure: { label: "Failed", cls: "bad" },
  error: { label: "Could not check", cls: "bad" },
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}

export default async function RepoPage({ params, searchParams }: Props) {
  if (!(await currentUser())) redirect("/signin");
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
  const orgSet = await latestOrgRuleSet(env.DB, open.org.id);
  const latest = snapshotData((await newestSnapshots(env.DB, repo.id)).any);
  const today = new Date().toISOString().slice(0, 10);

  const status = STATUS[repo.status] ?? STATUS.connected;
  const active = repo.status === "active";
  const health = active ? (await repoHealth(env.DB, [repo.id])).get(repo.id) : undefined;
  const behind = !!orgSet && !!latest && (latest.orgVersion ?? 0) < orgSet.version;
  // The checks come newest first, so the first one of each pull request is its latest.
  const newest = new Map<number | null, StoredOutcome>();
  for (const c of checks) if (!newest.has(c.pr_number)) newest.set(c.pr_number, JSON.parse(c.summary_json) as StoredOutcome);
  const failing = [...newest.values()].filter((o) => o.state !== "success").length;
  const setupPr = repo.setup_pr_url;

  let headline: string;
  let explain: string;
  let next: ReactNode;
  if (active) {
    headline = failing ? `Protected, but ${plural(failing, "pull request is", "pull requests are")} failing` : "This repository is protected";
    explain = failing
      ? "A pull request fails when it breaks your architecture rules."
      : "Voxium checks every pull request against your architecture rules. No recent pull request is failing.";
    next = failing ? (
      <>
        Open a failing pull request below. It says what broke and how to fix it. <a href="#checks">See the failing pull requests</a>
      </>
    ) : (
      "Nothing to do right now."
    );
  } else if (repo.status === "setup_pr_open") {
    headline = "Almost set up";
    explain = "Voxium opened a setup pull request. The checks start once it is merged.";
    next = setupPr ? (
      <>
        Merge the setup pull request on GitHub.{" "}
        <a className="btn" href={setupPr}>
          Open the setup pull request
        </a>
      </>
    ) : (
      "Merge the setup pull request on GitHub."
    );
  } else {
    headline = "Not protected yet";
    explain = "Voxium is not set up here, so no pull request is checked.";
    next = manager ? (
      <>
        Check Voxium&apos;s suggested rules, then open the setup pull request. Nothing changes in your repository until you do.
      </>
    ) : (
      "An Owner or Team Leader with write access sets it up."
    );
  }

  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [repo.full_name]]}
        title={repo.full_name}
        meta={<span className={`badge ${status.cls}`}>{status.label}</span>}
        lead="See if this repository is protected, what is failing and what to do next."
        actions={
          active ? (
            <a className="btn secondary" href={`/repos/${repo.id}/proposals?edit=1#edit`}>Request a change to the rules</a>
          ) : manager ? (
            <a className="btn" href={`/repos/${repo.id}/setup`}>Set up this repository</a>
          ) : null
        }
      />
      <RepoTabs id={repo.id} current="overview" active={active} manager={manager} />
      <ErrorNotice error={error} />

      <section className={`notice ${!active ? "info" : failing ? "error" : "ok"}`} aria-label="Status">
        <h2>{headline}</h2>
        <p>{explain}</p>
        <p>
          <strong>What to do:</strong> {next}
        </p>
        {behind && (
          <p className="small">
            A newer version of the organization rules is available (version {orgSet!.version}). This repository uses{" "}
            {latest!.orgVersion === null ? "none yet" : `version ${latest!.orgVersion}`}.
          </p>
        )}
        {active && (
          <p className="muted small">
            The check only stops merging if GitHub requires it. <a href={`/repos/${repo.id}/settings#protection`}>How to require it</a>
          </p>
        )}
        <details className="small">
          <summary>Technical details</summary>
          <p className="muted">
            Main branch: <code>{repo.default_branch}</code>
            {latest && (latest.orgVersion !== null || orgSet) && (
              <> · Organization rules: {latest.orgVersion === null ? "not added yet" : `version ${latest.orgVersion}`}</>
            )}
            {setupPr && (
              <>
                {" "}· Setup pull request: <a href={setupPr}>{setupPr}</a>
              </>
            )}
          </p>
        </details>
      </section>

      <div className="stats">
        <Stat label="Pull requests failing" value={failing} tone={failing ? "bad" : undefined} />
        <Stat label="Recent checks" value={checks.length} />
        <Stat label="Rule changes merged" value={decisions.length} />
      </div>

      {health && <HealthCard repoId={repo.id} of={health} manager={manager} />}

      {latest && latest.overrides.length > 0 && (
        <div className="card">
          <h3>Exceptions for organization rules</h3>
          <p className="muted small">An organization rule is switched off or softened here until a date.</p>
          {latest.overrides.map((o) => (
            <div key={o.rule}>
              <code>{o.rule}</code> is {o.action === "disable" ? "off" : "only a warning"} here until {o.expires} (owner {o.owner})
              {o.expires < today && <> <span className="badge bad">Expired: the rule applies again</span></>}
            </div>
          ))}
        </div>
      )}

      <div className="repo-grid">
        <div>
          <h2 id="checks">Recent pull request checks</h2>
          {checks.length === 0 && (
            <Empty>
              {active
                ? "No checks yet. Voxium checks each new pull request and shows the result here."
                : "No checks yet. Voxium checks each pull request once setup is done."}
            </Empty>
          )}
          {latestPerPull(checks).map(({ check: c, runs }) => {
            const o = JSON.parse(c.summary_json) as StoredOutcome;
            const result = RESULT[o.state] ?? { label: o.state, cls: "bad" };
            const breaks = o.newViolations.length;
            return (
              <div className="card check-card" key={c.id}>
                <div className="row">
                  <span>
                    <a className="item-title" href={`/repos/${repo.id}/pulls/${c.pr_number}`}>Pull request #{c.pr_number}</a>{" "}
                    <span className={`badge ${result.cls}`}>{result.label}</span>
                  </span>
                  <span className="muted small">{c.created_at}</span>
                </div>
                <div>{checkInWords(o.state, breaks, o.description)}</div>
                <details className="small">
                  <summary>{breaks > 0 ? "Show what broke" : "Technical details"}</summary>
                  {o.newViolations.map((v, i) => (
                    <div className="violation" key={i}>
                      <div>{v.message}</div>
                      <div className="muted">
                        <code>{v.ruleId}</code> {v.file}
                        {v.line ? `:${v.line}` : ""}
                      </div>
                    </div>
                  ))}
                  <p className="muted">
                    What Voxium posted on GitHub: {o.description}
                    {runs > 1 && ` Checked ${runs} times; this is the latest.`}
                  </p>
                </details>
              </div>
            );
          })}

          {summary && (
            <Section
              title="Voxium's suggested rules"
              hint={`${(summary.confidence * 100).toFixed(0)}% sure of the layer order`}
              open={!active}
            >
              <p className="muted">
                Voxium read {plural(summary.files, "file", "files")} and suggests these layers. Layers go top to bottom; each may only use the ones
                below it.
              </p>
              <div className="layers">
                {summary.layers.map((l, i) => (
                  <div className="layer" key={l}>
                    <strong>
                      {i + 1}. {l}
                    </strong>
                  </div>
                ))}
              </div>
              <p className="muted small">
                Known issues found: {summary.existingViolations}. These problems were there before; they don&apos;t block anyone.
              </p>
              <details className="small">
                <summary>Technical details</summary>
                {summary.layers.map((l) => (
                  <p className="muted" key={l}>
                    {l}: {(summary.modules[l] ?? []).join(", ")}
                  </p>
                ))}
                {summary.notes.map((n) => (
                  <p className="muted" key={n}>
                    Note: {n}
                  </p>
                ))}
              </details>
            </Section>
          )}
        </div>
        <div>
          {manager && (
            <section className="card row" id="settings">
              <div>
                <h3>Settings</h3>
                <p className="muted small">
                  The AI review is {repo.advisory_enabled === 1 ? "on" : "off"}. Access tokens and the agent files are there too.
                </p>
              </div>
              <a className="btn secondary" href={`/repos/${repo.id}/settings`}>Open settings</a>
            </section>
          )}

          <div className="section-head">
            <h2>History of rule changes</h2>
            {decisions.length > 0 && manager && (
              <form method="post" action={`/api/repos/${repo.id}/decisions`}>
                <button type="submit" className="secondary small-btn">Save this history in the repository</button>
              </form>
            )}
          </div>
          {decisions.length === 0 && <Empty>No rule changes yet. Each merged change to the rules shows up here.</Empty>}
          <ol className="timeline">
            {decisions.map((d) => (
              <li key={d.pr_number} className={d.kind === "unapproved" ? "bad" : "ok"}>
                <div className="card">
                  <div className="row">
                    <span>
                      <a className="item-title" href={`https://github.com/${repo.full_name}/pull/${d.pr_number}`}>#{d.pr_number}</a> {d.title}{" "}
                      <span className={`badge ${d.kind === "unapproved" ? "bad" : "ok"}`}>{DECISION_LABEL[d.kind]}</span>
                    </span>
                    <span className="muted small nowrap">{d.merged_at.replace("T", " ").replace(/(\.\d+)?Z$/, "")}</span>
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
                        <a href={`/repos/${repo.id}/settings#regenerate`}>Update the agent files</a> if this change did not.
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

/** The newest check of each pull request, with how many times it was checked. Checks come newest first. */
function latestPerPull<T extends { pr_number: number | null }>(checks: T[]): Array<{ check: T; runs: number }> {
  const seen = new Map<number | null, { check: T; runs: number }>();
  for (const c of checks) {
    const had = seen.get(c.pr_number);
    if (had) had.runs++;
    else seen.set(c.pr_number, { check: c, runs: 1 });
  }
  return [...seen.values()];
}
