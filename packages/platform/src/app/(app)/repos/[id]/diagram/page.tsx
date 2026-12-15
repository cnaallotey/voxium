import { notFound, redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { openRepo } from "@/lib/open-repo";
import { snapshotData } from "@/lib/snapshot-view";
import { newestSnapshots } from "@/lib/store";
import { canManage } from "@/lib/access";
import { MapView, type MapQuery } from "@/components/map-view";
import { Empty, PageHeader, RepoTabs } from "@/components/ui";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<MapQuery>;
}

/** The modules and the imports between them, as a picture and as a table, with the imports the rules forbid marked. */
export default async function DiagramPage({ params, searchParams }: Props) {
  if (!(await currentUser())) redirect("/signin");
  const open = await openRepo((await params).id);
  if (!open) notFound();
  const { env, repo, role, level } = open;
  const manager = canManage(role) && level !== "read";
  const query = await searchParams;
  const newest = await newestSnapshots(env.DB, repo.id);
  const row = newest.complete ?? newest.any;
  const snapshot = snapshotData(row);
  const header = () => (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [repo.full_name, `/repos/${repo.id}`], ["Map"]]}
        title="Map of your code"
        lead="Each box is an area of your code. Red arrows are rule breaks."
        actions={<a className="btn secondary" href={`/repos/${repo.id}/diagram/edit`}>Change the rules on the map</a>}
      />
      <RepoTabs id={repo.id} current="diagram" active={repo.status === "active"} manager={manager} />
    </>
  );
  if (!snapshot || !row) {
    return (
      <>
        {header()}
        <Empty>
          No map yet. Voxium draws it after it analyses the main branch, which happens after each merged pull request.
          {manager && (
            <>
              {" "}
              <a href={`/repos/${repo.id}/drift`}>Analyse it now on the Trend page</a>
            </>
          )}
        </Empty>
      </>
    );
  }

  return (
    <>
      {header()}
      <MapView snapshot={snapshot} row={row} href={`/repos/${repo.id}/diagram`} query={query} />
    </>
  );
}
