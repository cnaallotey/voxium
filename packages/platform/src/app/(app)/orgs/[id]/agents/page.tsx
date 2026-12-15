import { notFound, redirect } from "next/navigation";
import { agentReport } from "@/lib/agent-report";
import { currentUser } from "@/lib/auth";
import { listBitbucketRepos } from "@/lib/bitbucket-store";
import { getEnv } from "@/lib/env";
import { listGitlabProjects } from "@/lib/gitlab-store";
import { openMemberOrg } from "@/lib/open-org";
import { getOrg, getRole, listReposForUser } from "@/lib/store";
import { AgentReportView } from "@/components/agent-report";
import { Empty, OrgTabs, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ agent?: string }>;
}

/**
 * The Coding agents report across an organization, from the repositories the person can open, as on Insights: nothing
 * is added up from one they cannot. GitLab projects and Bitbucket repositories belong to the whole organization, so they
 * count only for someone GitHub confirms is one of its people.
 */
export default async function OrgAgentsPage({ params, searchParams }: Props) {
  const user = await currentUser();
  if (!user) redirect("/signin");
  const env = getEnv();
  const org = await getOrg(env.DB, Number((await params).id));
  const role = org && (await getRole(env.DB, user.id, org.id));
  if (!org || !role) notFound();
  const { agent } = await searchParams;
  const repos = (await listReposForUser(env.DB, user.id, org.id)).filter((r) => r.status === "active");
  const member = await openMemberOrg(org.id);
  const gitlab = member ? (await listGitlabProjects(env.DB, org.id)).map((p) => p.id) : [];
  const bitbucket = member ? (await listBitbucketRepos(env.DB, org.id)).map((r) => r.id) : [];
  const sources = repos.length + gitlab.length + bitbucket.length;
  const report = await agentReport(env.DB, repos.map((r) => r.id), new Date(), { gitlab, bitbucket });

  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [org.account_login, `/orgs/${org.id}/overview`], ["Coding agents"]]}
        title="Coding agents"
        lead={`Which coding agents break ${org.account_login}'s architecture most, across the ${sources} ${sources === 1 ? "repository" : "repositories"} you can open, and whether they are getting better.`}
      />
      <OrgTabs id={org.id} current="agents" role={role} />
      {sources === 0 ? (
        <Empty>
          Nothing to show yet. The report starts once a repository you can open is set up and its pull requests are checked.{" "}
          <a href={`/orgs/${org.id}/overview`}>See your repositories</a>
        </Empty>
      ) : (
        <AgentReportView report={report} href={`/orgs/${org.id}/agents`} selected={agent} />
      )}
    </>
  );
}
