import { notFound, redirect } from "next/navigation";
import { ADVISORY_MODEL } from "@/lib/advisory";
import type { StoredOutcome } from "@/lib/analysis-types";
import { currentUser } from "@/lib/auth";
import { latestGitlabSnapshot, listGitlabChecks } from "@/lib/gitlab-store";
import { openHostRepo } from "@/lib/open-host";
import { HostTabs, MainBranch } from "@/components/host-pages";
import { Empty, ErrorNotice, PageHeader, StateBadge } from "@/components/ui";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}

/**
 * A connected GitLab project: the newest analysis of its default branch and the checks of its merge requests, for the
 * people of the organization it is connected to, as GitHub confirms them at that moment: an outside collaborator of
 * some of its repositories sees nothing here. What can be changed here is for its Owners and Team Leaders.
 */
export default async function GitlabProjectPage({ params, searchParams }: Props) {
  const user = await currentUser();
  if (!user) redirect("/signin");
  const open = await openHostRepo("gitlab", (await params).id);
  if (!open) notFound();
  const { env, org, manager, row: project, web } = open;
  const { error } = await searchParams;
  const checks = await listGitlabChecks(env.DB, project.id);
  const snap = await latestGitlabSnapshot(env.DB, project.id);
  const action = `/api/orgs/${org.id}/gitlab`;

  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [org.account_login, `/orgs/${org.id}/settings#gitlab`], [project.path]]}
        title={project.path}
        meta={
          <>
            <span className="badge">GitLab</span>
            <span>main branch <code>{project.default_branch}</code></span>
            <span>{new URL(project.host).host}</span>
          </>
        }
        lead="See how this GitLab project is doing, and which merge requests Voxium checked."
        actions={<a className="btn secondary" href={web}>Open on GitLab</a>}
      />
      <HostTabs host="gitlab" id={project.id} current="overview" />
      <ErrorNotice error={error} />

      <MainBranch snap={snap} branch={project.default_branch} manager={manager} />

      <h2>Merge request checks</h2>
      {checks.length === 0 && <Empty>No merge requests checked yet. Voxium checks each one into a branch with its rules when it is opened or updated.</Empty>}
      {checks.map((c) => {
        const o = JSON.parse(c.summary_json) as StoredOutcome;
        return (
          <div className="card check-card" key={c.id}>
            <div className="row">
              <span>
                <a className="item-title" href={`${web}/-/merge_requests/${c.mr_iid}`}>!{c.mr_iid}</a> <StateBadge state={o.state} />{" "}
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
              <span className={`badge ${project.advisory_enabled ? "ok" : ""}`}>{project.advisory_enabled ? "On" : "Off"}</span>
            </div>
            <p className="muted small">
              An AI reviews each merge request into {project.default_branch} against your advisory rules and comments. It never blocks.
            </p>
            <p className="muted small">The changes in each merge request are sent to Anthropic. Voxium stores none of them.</p>
            <details>
              <summary className="muted small">Technical details</summary>
              <p className="muted small">
                The review uses {ADVISORY_MODEL} and shows as the <code>voxium/advisory</code> status and a comment.
              </p>
            </details>
            <form method="post" action={action}>
              <input type="hidden" name="project_id" value={project.id} />
              <input type="hidden" name="action" value={project.advisory_enabled ? "advisory_off" : "advisory_on"} />
              <button type="submit" className={project.advisory_enabled ? "secondary" : undefined}>
                {project.advisory_enabled ? "Turn the advisory review off" : "Turn the advisory review on"}
              </button>
            </form>
          </section>
          <section className="card settings-card">
            <h3>Make the Voxium check required</h3>
            <p className="muted small">Do this in GitLab so nothing can be merged while the check fails.</p>
            <ol className="steps-list">
              <li>
                Under <strong>Settings → Merge requests</strong>, turn on <strong>Pipelines must succeed</strong>. The Voxium check counts as part of
                the pipeline.
              </li>
              <li>
                Protect {project.default_branch} so only merge requests can change it. Keep Voxium's token at the Maintainer role so it can post results.
              </li>
              <li>
                A change to the rules needs approval from a Maintainer who did not write it, or from <a href="/docs/owners">the owners of the modules</a>{" "}
                it touches. The approval counts only for the version it was given on.
              </li>
            </ol>
          </section>
          <div className="form-actions">
            <form method="post" action={action}>
              <input type="hidden" name="project_id" value={project.id} />
              <input type="hidden" name="action" value="analyse" />
              <button type="submit" className="secondary">Check the main branch now</button>
            </form>
            <form method="post" action={action}>
              <input type="hidden" name="project_id" value={project.id} />
              <input type="hidden" name="action" value="disconnect" />
              <button type="submit" className="danger">Disconnect this project</button>
            </form>
          </div>
        </>
      )}
    </>
  );
}
