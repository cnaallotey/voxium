import { ARCH_FILE_PATH } from "@voxium/core";
import { notFound, redirect } from "next/navigation";
import { RulesMapEditor } from "@/components/rules-map-editor";
import { canManage } from "@/lib/access";
import { parseArch } from "@/lib/analysis";
import { currentUser } from "@/lib/auth";
import { getBranchSha, getFileAtRef } from "@/lib/github";
import { openRepo } from "@/lib/open-repo";
import { rulesHash } from "@/lib/proposals";
import { snapshotData } from "@/lib/snapshot-view";
import { newestSnapshots } from "@/lib/store";
import { Empty, ErrorNotice, Notice, PageHeader, RepoTabs } from "@/components/ui";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}

/**
 * The rules as a map to change by hand, which anyone who may open the repository may use: what it makes is a proposal, as
 * any other, that an Owner or Team Leader approves before it becomes a pull request.
 */
export default async function EditMapPage({ params, searchParams }: Props) {
  if (!(await currentUser())) redirect("/signin");
  const open = await openRepo((await params).id);
  if (!open) notFound();
  const { env, repo, token, role, level } = open;
  const manager = canManage(role) && level !== "read";
  const { error } = await searchParams;
  const archText = await getFileAtRef(token, repo.full_name, ARCH_FILE_PATH, await getBranchSha(token, repo.full_name, repo.default_branch));
  const current = parseArch(archText);
  const header = (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [repo.full_name, `/repos/${repo.id}`], ["Map", `/repos/${repo.id}/diagram`], ["Change the rules"]]}
        title="Change the rules on the map"
        lead="Move areas between layers, forbid or allow imports between them, rename or split an area. It goes out as a proposal, never straight to your branch."
      />
      <RepoTabs id={repo.id} current="diagram" active={repo.status === "active"} manager={manager} />
      <ErrorNotice error={error} />
    </>
  );
  if (!current) {
    return (
      <>
        {header}
        <Empty>Voxium is not set up on the default branch, or its rules are invalid, so there is nothing to change here yet.</Empty>
      </>
    );
  }

  const against = await rulesHash(archText);
  const newest = await newestSnapshots(env.DB, repo.id);
  const row = newest.complete ?? newest.any;
  const snapshot = snapshotData(row);
  const known = (m: string) => Object.prototype.hasOwnProperty.call(current.modules, m);
  const edges = (snapshot?.edges ?? []).filter((e) => known(e.from) && known(e.to) && e.from !== e.to).map((e) => ({ from: e.from, to: e.to, imports: e.imports }));
  const files = Object.fromEntries((snapshot?.modules ?? []).filter((m) => known(m.name)).map((m) => [m.name, m.files]));

  return (
    <>
      {header}
      {!snapshot ? (
        <Notice tone="info">There is no check of the main branch yet, so no imports are drawn. You can still change the rules.</Notice>
      ) : (
        <p className="muted small">
          Imports from the check of the main branch on {row!.created_at} (<code>{row!.commit_sha.slice(0, 7)}</code>)
          {snapshot.truncated ? ", where there were too many links to keep them all" : ""}.
        </p>
      )}
      <noscript>
        <Notice tone="warn">The map needs JavaScript. Without it, change the rules with the editor on the <a href={`/repos/${repo.id}/proposals?edit=1#edit`}>Proposals page</a>.</Notice>
      </noscript>
      <RulesMapEditor start={current} against={against} action={`/api/repos/${repo.id}/proposals`} edges={edges} files={files} keep={`voxium-map-${repo.id}-${against}`} refused={!!error} />
    </>
  );
}
