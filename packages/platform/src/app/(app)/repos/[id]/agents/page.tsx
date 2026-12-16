import { notFound, redirect } from "next/navigation";
import { canManage } from "@/lib/access";
import { agentReport } from "@/lib/agent-report";
import { currentUser } from "@/lib/auth";
import { openRepo } from "@/lib/open-repo";
import { AgentReportView } from "@/components/agent-report";
import { PageHeader, RepoTabs } from "@/components/ui";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ agent?: string }>;
}

/** Which coding agents open pull requests in a repo that break its rules, how often, and whether that gets better. */
export default async function RepoAgentsPage({ params, searchParams }: Props) {
  if (!(await currentUser())) redirect("/signin");
  const open = await openRepo((await params).id);
  if (!open) notFound();
  const { env, repo, role, level } = open;
  const { agent } = await searchParams;
  const report = await agentReport(env.DB, [repo.id]);

  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [repo.full_name, `/repos/${repo.id}`], ["Coding agents"]]}
        title="Coding agents"
        lead="See which coding agents open pull requests that break your rules, and whether they are getting better."
      />
      <RepoTabs id={repo.id} current="agents" active={repo.status === "active"} manager={canManage(role) && level !== "read"} />
      <AgentReportView report={report} href={`/repos/${repo.id}/agents`} selected={agent} />
    </>
  );
}
