import { notFound, redirect } from "next/navigation";
import { agentReport } from "@/lib/agent-report";
import { currentUser } from "@/lib/auth";
import { listHostSnapshots, newestHostSnapshots, type Host } from "@/lib/host-snapshots";
import { openHostRepo } from "@/lib/open-host";
import { snapshotData } from "@/lib/snapshot-view";
import { AgentReportView } from "./agent-report";
import { HintStat } from "./hint-stat";
import { MapView, type MapQuery } from "./map-view";
import { AnalysesTable, SnapshotTables, TrendFigure, trendStory } from "./trend-view";
import { Empty, PageHeader, Tabs } from "./ui";

/**
 * The Trend, Coding agents and Map pages of a GitLab project or Bitbucket repository, the same as those of a GitHub
 * repository where the host has what they show. For the people of the organization it is connected to.
 */

export type HostTab = "overview" | "drift" | "agents" | "diagram" | "ask";

export function HostTabs({ host, id, current }: { host: Host; id: number; current: HostTab }) {
  const at = `/${host}/${id}`;
  return (
    <Tabs
      label={host === "gitlab" ? "Project" : "Repository"}
      items={[
        { label: "Overview", href: at, current: current === "overview" },
        { label: "Trend", href: `${at}/drift`, current: current === "drift" },
        { label: "Coding agents", href: `${at}/agents`, current: current === "agents" },
        { label: "Map", href: `${at}/diagram`, current: current === "diagram" },
        { label: "Ask", href: `${at}/ask`, current: current === "ask" },
      ]}
    />
  );
}

/** The newest counts of the main branch, or why there are none. */
export function MainBranch({ snap, branch, manager }: { snap: { complete: number; new_count: number; baseline_count: number; excepted_count: number; warn_count: number; created_at: string; commit_sha: string } | null; branch: string; manager: boolean }) {
  return (
    <>
      <h2>Main branch</h2>
      {!snap ? (
        <Empty>Not checked yet. Voxium checks it after the next push to {branch}{manager ? ", or when you click Check the main branch now below" : ""}.</Empty>
      ) : snap.complete ? (
        <>
          <div className="stats">
            <HintStat label="New rule breaks" value={snap.new_count} tone={snap.new_count > 0 ? "bad" : "ok"} hint="Someone should fix these." />
            <HintStat label="Known issues" value={snap.baseline_count} hint="Problems that were there before. They don't block anyone." />
            <HintStat label="Covered by exceptions" value={snap.excepted_count} hint="A rule switched off for some files until a date." />
            <HintStat label="Warnings" value={snap.warn_count} hint="Shown, but they never block." />
          </div>
          <p className="muted small">Last checked on {snap.created_at} (commit <code>{snap.commit_sha.slice(0, 7)}</code>).</p>
        </>
      ) : (
        <p className="muted">
          The last check could not read all of the code, so it has no numbers. <span className="small">(commit <code>{snap.commit_sha.slice(0, 7)}</code>)</span>
        </p>
      )}
    </>
  );
}

interface Props<Q = object> {
  params: Promise<{ id: string }>;
  searchParams: Promise<Q>;
}

async function open(host: Host, params: Props["params"]) {
  if (!(await currentUser())) redirect("/signin");
  const found = await openHostRepo(host, (await params).id);
  if (!found) notFound();
  return found;
}

const NOT_YET = "Voxium analyses the main branch after each push to it";

export async function HostDriftPage({ host, params }: { host: Host } & Pick<Props, "params">) {
  const { env, row, name } = await open(host, params);
  const rows = await listHostSnapshots(env.DB, host, row.id);
  const newest = await newestHostSnapshots(env.DB, host, row.id);
  const latest = snapshotData(newest.complete ?? newest.any);
  // An incomplete analysis could say zero for what it did not read, so it is never part of the trend.
  const trend = rows.filter((r) => r.complete === 1);
  const story = trendStory(trend);
  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [name, `/${host}/${row.id}`], ["Trend"]]}
        title="Trend"
        lead="See whether known issues on your main branch are going down over time."
      />
      <HostTabs host={host} id={row.id} current="drift" />
      {rows.length === 0 ? (
        <Empty>No analysis yet. {NOT_YET}.</Empty>
      ) : (
        <>
          {story && <h2>{story}</h2>}
          <TrendFigure trend={trend} after="push" />
          <AnalysesTable rows={rows} />
        </>
      )}
      {latest && <SnapshotTables snapshot={latest} complete={newest.complete !== null} />}
    </>
  );
}

export async function HostDiagramPage({ host, params, searchParams }: { host: Host } & Props<MapQuery>) {
  const { env, row, name } = await open(host, params);
  const query = await searchParams;
  const newest = await newestHostSnapshots(env.DB, host, row.id);
  const shown = newest.complete ?? newest.any;
  const snapshot = snapshotData(shown);
  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [name, `/${host}/${row.id}`], ["Map"]]}
        title="Map of your code"
        lead="Each box is an area of your code. Red arrows are rule breaks."
      />
      <HostTabs host={host} id={row.id} current="diagram" />
      {snapshot && shown ? <MapView snapshot={snapshot} row={shown} href={`/${host}/${row.id}/diagram`} query={query} /> : <Empty>No map yet. {NOT_YET}, and draws the map from that.</Empty>}
    </>
  );
}

export async function HostAgentsPage({ host, params, searchParams }: { host: Host } & Props<{ agent?: string }>) {
  const { env, row, name } = await open(host, params);
  const { agent } = await searchParams;
  const report = await agentReport(env.DB, [], new Date(), { [host]: [row.id] });
  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [name, `/${host}/${row.id}`], ["Coding agents"]]}
        title="Coding agents"
        lead={`See which coding agents open ${host === "gitlab" ? "merge requests" : "pull requests"} that break your rules, and whether they are getting better.`}
      />
      <HostTabs host={host} id={row.id} current="agents" />
      <AgentReportView report={report} href={`/${host}/${row.id}/agents`} selected={agent} />
    </>
  );
}
