import { notFound, redirect } from "next/navigation";
import type { Snapshot } from "@voxium/core";
import { currentUser } from "@/lib/auth";
import { openRepo } from "@/lib/open-repo";
import { snapshotData } from "@/lib/snapshot-view";
import { newestSnapshots } from "@/lib/store";
import { canManage } from "@/lib/access";
import { Empty, Notice, PageHeader, RepoTabs, TableWrap } from "@/components/ui";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  /** module shows one module's imports; from and to list the imports behind one edge. */
  searchParams: Promise<{ module?: string; from?: string; to?: string }>;
}

/** Above this many modules the picture would be unreadable, so only the table is shown. */
const MAX_DRAWN_MODULES = 60;
const BOX_W = 130;
const BOX_H = 36;
const ROW_H = 96;
const WIDTH = 860;

const short = (name: string) => (name.length > 16 ? `${name.slice(0, 15)}…` : name);

/** Where each module's box goes: a row for each layer from the top, and one more for the modules outside the layers. */
function place(snapshot: Snapshot): Map<string, { x: number; y: number }> {
  const rows: string[][] = [];
  for (const m of snapshot.modules) {
    const row = m.layer ?? -1;
    if (row >= 0) (rows[row] ??= []).push(m.name);
  }
  const outside = snapshot.modules.filter((m) => m.layer === null).map((m) => m.name);
  const all = [...rows.filter(Boolean), ...(outside.length ? [outside] : [])];
  const at = new Map<string, { x: number; y: number }>();
  all.forEach((row, r) => {
    const gap = WIDTH / row.length;
    row.forEach((name, i) => at.set(name, { x: gap * i + gap / 2 - BOX_W / 2, y: r * ROW_H }));
  });
  return at;
}

/** The modules and the imports between them, as a picture and as a table, with the imports the rules forbid marked. */
export default async function DiagramPage({ params, searchParams }: Props) {
  if (!(await currentUser())) redirect("/signin");
  const open = await openRepo((await params).id);
  if (!open) notFound();
  const { env, repo, role, level } = open;
  const manager = canManage(role) && level !== "read";
  const { module: wanted, from: askedFrom, to: askedTo } = await searchParams;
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

  const focus = snapshot.modules.some((m) => m.name === wanted) ? wanted! : null;
  const edges = snapshot.edges.filter((e) => !focus || e.from === focus || e.to === focus);
  const drawn = snapshot.modules.length <= MAX_DRAWN_MODULES;
  const at = place(snapshot);
  const rowsUsed = Math.max(1, ...[...at.values()].map((p) => p.y / ROW_H + 1));
  const forbidden = edges.filter((e) => e.violating > 0);
  // The edge whose imports are listed, found among the snapshot's own, so that the address can only pick one of them.
  const opened = snapshot.edges.find((e) => e.from === askedFrom && e.to === askedTo) ?? null;
  const listHref = (e: { from: string; to: string }) =>
    `/repos/${repo.id}/diagram?${new URLSearchParams({ ...(focus ? { module: focus } : {}), from: e.from, to: e.to })}#imports`;

  return (
    <>
      {header()}
      <p className="muted small">
        An arrow means one area uses code from another; red ones show how many uses break a rule. Layers go top to bottom; each may only use the
        ones below it.
      </p>
      <p className="muted small">
        Drawn from the main branch on {row.created_at} (<code>{row.commit_sha.slice(0, 7)}</code>).
      </p>
      {row.complete !== 1 && <Notice tone="warn"><span className="badge warn">incomplete</span> Some code could not be read, so some arrows may be missing.</Notice>}
      {snapshot.truncated && <Notice tone="info">There were too many links to keep them all, so the ones with rule breaks were kept first.</Notice>}
      <p>
        {focus ? (
          <>
            Showing only <code>{focus}</code> and the areas it links with. <a href={`/repos/${repo.id}/diagram`}>Show all</a>
          </>
        ) : (
          <span className="muted">Click an area&apos;s name in the table to see only its links.</span>
        )}
      </p>

      {drawn ? (
        <div className="figure">
          <svg role="img" aria-labelledby="diagram-title" viewBox={`-10 -10 ${WIDTH + 20} ${rowsUsed * ROW_H}`} width="100%">
            {/* One string: React leaves a title with several children empty. */}
            <title id="diagram-title">
              {`${snapshot.modules.length} areas of code and ${edges.length} links between them, ${forbidden.length} of them with rule breaks. The table below lists them.`}
            </title>
            <defs>
              <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--muted)" />
              </marker>
              <marker id="arrow-bad" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--bad)" />
              </marker>
            </defs>
            {edges.map((e) => {
              const a = at.get(e.from);
              const b = at.get(e.to);
              if (!a || !b) return null;
              const down = b.y >= a.y;
              const x1 = a.x + BOX_W / 2;
              const y1 = a.y + (down ? BOX_H : 0);
              const x2 = b.x + BOX_W / 2;
              const y2 = b.y + (down ? 0 : BOX_H);
              const bad = e.violating > 0;
              return (
                <a key={`${e.from}\u0000${e.to}`} href={listHref(e)}>
                  <title>{`${e.from} uses ${e.to} ${e.imports} time(s)${bad ? `, ${e.violating} of them rule breaks` : ""}`}</title>
                  <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={bad ? "var(--bad)" : "var(--muted)"} strokeWidth={bad ? 3 : 1} strokeDasharray={bad ? "7 4" : undefined} opacity={bad ? 1 : 0.6} markerEnd={`url(#${bad ? "arrow-bad" : "arrow"})`} />
                  {/* A wider line nobody sees, so that a thin arrow is easy to click. */}
                  <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth={14} />
                  {bad && (
                    <text x={(x1 + x2) / 2 + 4} y={(y1 + y2) / 2} fill="var(--bad)" fontSize={12} fontWeight={700}>
                      ✕ {e.violating}
                    </text>
                  )}
                </a>
              );
            })}
            {snapshot.modules.map((m) => {
              const p = at.get(m.name)!;
              return (
                <g key={m.name}>
                  <title>{`${m.name}: ${m.files} file(s), ${m.debt} known issue(s)`}</title>
                  <rect x={p.x} y={p.y} width={BOX_W} height={BOX_H} rx={8} fill="var(--panel)" stroke={m.name === focus ? "var(--accent)" : "var(--line)"} strokeWidth={m.name === focus ? 2 : 1} />
                  <text x={p.x + BOX_W / 2} y={p.y + BOX_H / 2 + 4} textAnchor="middle" fill="var(--text)" fontSize={12}>{short(m.name)}</text>
                </g>
              );
            })}
          </svg>
        </div>
      ) : (
        <Notice tone="info">There are {snapshot.modules.length} areas, too many to draw clearly, so only the table is shown.</Notice>
      )}

      <h2>How the areas use each other</h2>
      <TableWrap>
        <table>
          <thead><tr><th>Area</th><th>Uses</th><th>Times</th><th>Rule breaks</th><th><span className="visually-hidden">Files behind it</span></th></tr></thead>
          <tbody>
            {edges.map((e) => (
              <tr key={`${e.from}\u0000${e.to}`}>
                <td><a href={`/repos/${repo.id}/diagram?module=${encodeURIComponent(e.from)}`}><code>{e.from}</code></a></td>
                <td><a href={`/repos/${repo.id}/diagram?module=${encodeURIComponent(e.to)}`}><code>{e.to}</code></a></td>
                <td>{e.imports}</td>
                <td>{e.violating > 0 ? <span className="badge bad">{e.violating} rule break{e.violating === 1 ? "" : "s"}</span> : "None"}</td>
                <td><a href={listHref(e)} aria-label={`Show the files in ${e.from} that use ${e.to}`}>Show files</a></td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
      {edges.length === 0 && <Empty>No area uses another yet, so there is nothing to draw.</Empty>}

      {opened && (
        <section id="imports">
          <h2>
            Files in <code>{opened.from}</code> that use <code>{opened.to}</code>
          </h2>
          {!opened.samples?.length ? (
            <Empty>This analysis kept only the count ({opened.imports}), not the files, to stay small.</Empty>
          ) : (
            <>
              <p className="muted small">
                {opened.samples.length < opened.imports ? `Showing ${opened.samples.length} of ${opened.imports}, rule breaks first.` : `Showing all ${opened.imports}.`}{" "}
                From the analysis of <code>{row.commit_sha.slice(0, 7)}</code>.
              </p>
              <TableWrap>
                <table>
                  <thead><tr><th>File</th><th>Uses file</th><th>Through</th><th>Rule break</th></tr></thead>
                  <tbody>
                    {opened.samples.map((x, i) => (
                      <tr key={i}>
                        <td><code>{x.from}{x.line ? `:${x.line}` : ""}</code></td>
                        <td><code>{x.to}</code></td>
                        <td className="muted">{x.via ? <code>{x.via}</code> : "directly"}</td>
                        <td>{x.violating ? <span className="badge bad">rule break</span> : <span className="muted">no</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            </>
          )}
        </section>
      )}
    </>
  );
}
