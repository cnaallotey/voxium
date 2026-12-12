import { notFound, redirect } from "next/navigation";
import type { StoredOutcome } from "@/lib/analysis-types";
import { currentUser } from "@/lib/auth";
import { WEB } from "@/lib/bitbucket";
import { getBitbucketRepo, listBitbucketChecks } from "@/lib/bitbucket-store";
import { getEnv } from "@/lib/env";
import { openMemberOrg } from "@/lib/open-org";
import { Empty, ErrorNotice, PageHeader, StateBadge } from "@/components/ui";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}

/**
 * A connected Bitbucket repository: the checks of its pull requests, for the people of the organization it is connected
 * to, as GitHub confirms them at that moment. What can be changed here is for its Owners and Team Leaders.
 */
export default async function BitbucketRepoPage({ params, searchParams }: Props) {
  const user = await currentUser();
  if (!user) redirect("/signin");
  const env = getEnv();
  const id = (await params).id;
  const repo = /^\d{1,10}$/.test(id) ? await getBitbucketRepo(env.DB, Number(id)) : null;
  const open = repo && (await openMemberOrg(repo.org_id));
  if (!repo || !open) notFound();
  const { org, role } = open;
  const { error } = await searchParams;
  const manager = role === "owner" || role === "team_leader";
  const checks = await listBitbucketChecks(env.DB, repo.id);
  const web = `${WEB}/${repo.full_name}`;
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
        lead="See which pull requests of this Bitbucket repository Voxium checked."
        actions={<a className="btn secondary" href={web}>Open on Bitbucket</a>}
      />
      <ErrorNotice error={error} />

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
              <input type="hidden" name="action" value="disconnect" />
              <button type="submit" className="danger">Disconnect this repository</button>
            </form>
          </div>
        </>
      )}
    </>
  );
}
