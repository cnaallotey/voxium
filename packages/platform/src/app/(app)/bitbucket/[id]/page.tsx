import { notFound, redirect } from "next/navigation";
import { ADVISORY_MODEL } from "@/lib/advisory";
import type { StoredOutcome } from "@/lib/analysis-types";
import { currentUser } from "@/lib/auth";
import { listBitbucketChecks } from "@/lib/bitbucket-store";
import { listHostSnapshots } from "@/lib/host-snapshots";
import { openHostRepo } from "@/lib/open-host";
import { HostTabs, MainBranch } from "@/components/host-pages";
import { Empty, ErrorNotice, PageHeader, StateBadge } from "@/components/ui";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}

/**
 * A connected Bitbucket repository: the newest analysis of its main branch and the checks of its pull requests, for the people of the organization it is connected
 * to, as GitHub confirms them at that moment. What can be changed here is for its Owners and Team Leaders.
 */
export default async function BitbucketRepoPage({ params, searchParams }: Props) {
  const user = await currentUser();
  if (!user) redirect("/signin");
  const open = await openHostRepo("bitbucket", (await params).id);
  if (!open) notFound();
  const { env, org, manager, row: repo, web } = open;
  const { error } = await searchParams;
  const checks = await listBitbucketChecks(env.DB, repo.id);
  const snap = (await listHostSnapshots(env.DB, "bitbucket", repo.id, 1))[0] ?? null;
  const action = `/api/orgs/${org.id}/bitbucket`;

  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [org.account_login, `/orgs/${org.id}/settings#bitbucket`], [repo.full_name]]}
        title={repo.full_name}
        meta={
          <>
            <span className="badge">Bitbucket</span>
            <span>main branch <code>{repo.default_branch}</code></span>
          </>
        }
        lead="See how this Bitbucket repository is doing, and which pull requests Voxium checked."
        actions={<a className="btn secondary" href={web}>Open on Bitbucket</a>}
      />
      <HostTabs host="bitbucket" id={repo.id} current="overview" />
      <ErrorNotice error={error} />

      <MainBranch snap={snap} branch={repo.default_branch} manager={manager} />
      {repo.push_hook !== 1 && (
        <p className="muted small">
          This repository was connected before Voxium analysed main branches. Voxium adds pushes to its webhook at the next pull request check
          {manager ? ", or when you click Check the main branch now below" : ""}.
        </p>
      )}

      <h2>Pull request checks</h2>
      {checks.length === 0 && <Empty>No pull requests checked yet. Voxium checks each one into a branch with its rules when it is opened or pushed to.</Empty>}
      {checks.map((c) => {
        const o = JSON.parse(c.summary_json) as StoredOutcome;
        return (
          <div className="card check-card" key={c.id}>
            <div className="row">
              <span>
                <a className="item-title" href={`${web}/pull-requests/${c.pr_id}`}>#{c.pr_id}</a> <StateBadge state={o.state} />{" "}
                <span className="muted small">into {c.target_branch}</span>
              </span>
              <span className="muted small">{c.created_at}</span>
            </div>
            <div className="muted">{o.description}</div>
            {o.newViolations.map((v, i) => (
              <div className="violation" key={i}>
                {v.message}
                <div className="muted small">
                  <code>{v.ruleId}</code> {v.file}{v.line ? `:${v.line}` : ""}
                </div>
              </div>
            ))}
          </div>
        );
      })}

      {manager && (
        <>
          <h2>Settings</h2>
          <section className="card settings-card">
            <div className="row">
              <h3>Advisory review</h3>
              <span className={`badge ${repo.advisory_enabled ? "ok" : ""}`}>{repo.advisory_enabled ? "On" : "Off"}</span>
            </div>
            <p className="muted small">
              An AI reviews each pull request into {repo.default_branch} against your advisory rules and comments. It never blocks.
            </p>
            <p className="muted small">The changes in each pull request are sent to Anthropic. Voxium stores none of them.</p>
            <details>
              <summary className="muted small">Technical details</summary>
              <p className="muted small">
                The review uses {ADVISORY_MODEL} and shows as a comment only. It has no build status, as Bitbucket would count one as a passed build.
              </p>
            </details>
            <form method="post" action={action}>
              <input type="hidden" name="repo_id" value={repo.id} />
              <input type="hidden" name="action" value={repo.advisory_enabled ? "advisory_off" : "advisory_on"} />
              <button type="submit" className={repo.advisory_enabled ? "secondary" : undefined}>
                {repo.advisory_enabled ? "Turn the advisory review off" : "Turn the advisory review on"}
              </button>
            </form>
          </section>
          <section className="card settings-card">
            <h3>Make the Voxium check required</h3>
            <p className="muted small">Do this in Bitbucket so nothing can be merged while the check fails.</p>
            <ol className="steps-list">
              <li>
                Under <strong>Repository settings → Branch restrictions</strong>, add a restriction for {repo.default_branch} and turn on{" "}
                <strong>Check for at least 1 passed build</strong> (on Bitbucket&apos;s Premium plan, also <strong>Prevent a merge with unresolved merge checks</strong>).
              </li>
              <li>Allow changes to {repo.default_branch} only through pull requests.</li>
              <li>
                A change to the rules needs approval from someone with the Admin permission on the repository who did not write it. The approval counts only
                for the commit it was given on.
              </li>
            </ol>
          </section>
          <div className="form-actions">
            <form method="post" action={action}>
              <input type="hidden" name="repo_id" value={repo.id} />
              <input type="hidden" name="action" value="analyse" />
              <button type="submit" className="secondary">Check the main branch now</button>
            </form>
            <form method="post" action={action}>
              <input type="hidden" name="repo_id" value={repo.id} />
              <input type="hidden" name="action" value="disconnect" />
              <button type="submit" className="danger">Disconnect this repository</button>
            </form>
          </div>
        </>
      )}
    </>
  );
}
