import type { Snapshot } from "@voxium/core";
import { polyline } from "@/lib/snapshot-view";
import type { SnapshotCounts } from "@/lib/store";
import { Empty, Notice, TableWrap } from "./ui";

/** The parts of a Trend page that every code host shares: how known issues went, every analysis, and what the newest found. */

const W = 640;
const H = 180;

/** Where the known issues went, from the first complete analysis to the newest, or null with fewer than two. */
export function trendStory(trend: SnapshotCounts[]): string | null {
  const first = trend[0];
  const lastOne = trend.at(-1);
  if (!first || !lastOne || trend.length < 2) return null;
  const since = first.created_at.slice(0, 10);
  if (lastOne.baseline_count < first.baseline_count) return `Known issues went down from ${first.baseline_count} to ${lastOne.baseline_count} since ${since}.`;
  if (lastOne.baseline_count > first.baseline_count) return `Known issues went up from ${first.baseline_count} to ${lastOne.baseline_count} since ${since}.`;
  return lastOne.baseline_count === 0 ? `No known issues since ${since}.` : `Known issues stayed at ${lastOne.baseline_count} since ${since}.`;
}

/** Known issues and new rule breaks over the complete analyses. `after` says what each comes after. */
export function TrendFigure({ trend, after }: { trend: SnapshotCounts[]; after: string }) {
  const max = Math.max(1, ...trend.map((r) => Math.max(r.baseline_count, r.new_count)));
  if (trend.length < 2) return <Empty>No trend yet. It needs two complete analyses of the main branch, one after each {after}.</Empty>;
  return (
    <div className="figure">
      <svg role="img" aria-labelledby="trend-title" viewBox={`-40 -10 ${W + 60} ${H + 40}`} width="100%" style={{ maxWidth: W + 60 }}>
        {/* One string: React leaves a title with several children empty. */}
        <title id="trend-title">
          {`Known issues went from ${trend[0].baseline_count} to ${trend.at(-1)!.baseline_count}, and new rule breaks from ${trend[0].new_count} to ${trend.at(-1)!.new_count}, over ${trend.length} analyses.`}
        </title>
        <line x1={0} y1={H} x2={W} y2={H} stroke="var(--line)" />
        <line x1={0} y1={0} x2={0} y2={H} stroke="var(--line)" />
        <line x1={0} y1={H / 2} x2={W} y2={H / 2} stroke="var(--line)" strokeDasharray="2 4" />
        <text x={-8} y={4} textAnchor="end" fill="var(--muted)" fontSize={11}>{max}</text>
        <text x={-8} y={H} textAnchor="end" fill="var(--muted)" fontSize={11}>0</text>
        <polyline points={polyline(trend.map((r) => r.baseline_count), W, H, max)} fill="none" stroke="var(--accent)" strokeWidth={2.5} strokeLinejoin="round" />
        <polyline points={polyline(trend.map((r) => r.new_count), W, H, max)} fill="none" stroke="var(--bad)" strokeWidth={2.5} strokeDasharray="6 4" strokeLinejoin="round" />
        <text x={0} y={H + 24} fill="var(--accent)" fontSize={12}>── known issues</text>
        <text x={160} y={H + 24} fill="var(--bad)" fontSize={12}>- - new rule breaks</text>
      </svg>
    </div>
  );
}

/** The newest 50 analyses, complete or not. `scores` adds the health score, which GitHub repositories have. */
export function AnalysesTable({ rows, scores = false }: { rows: SnapshotCounts[]; scores?: boolean }) {
  return (
    <>
      <h2 id="analyses">Every analysis</h2>
      <TableWrap>
        <table>
          <thead>
            <tr><th>Date</th>{scores && <th className="num">Health score</th>}<th className="num">Known issues</th><th className="num">New rule breaks</th><th className="num">Covered by exceptions</th><th className="num">Warnings</th><th>Commit</th></tr>
          </thead>
          <tbody>
            {[...rows].reverse().slice(0, 50).map((r) => (
              <tr key={r.id}>
                <td className="muted">{r.created_at}</td>
                {scores && <td className="num">{r.score ?? <span className="muted">-</span>}</td>}
                {r.complete === 1 ? (
                  <>
                    <td className="num">{r.baseline_count}</td><td className="num">{r.new_count}</td><td className="num">{r.excepted_count}</td><td className="num">{r.warn_count}</td>
                  </>
                ) : (
                  <td colSpan={4}><span className="badge warn">incomplete</span> some code could not be read, so the numbers are not known</td>
                )}
                <td><code className="muted">{r.commit_sha.slice(0, 7)}</code></td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </>
  );
}

/** What the newest analysis found: known issues by rule and by module, and the exceptions. */
export function SnapshotTables({ snapshot: latest, complete }: { snapshot: Snapshot; complete: boolean }) {
  const today = new Date().toISOString().slice(0, 10);
  return (
    <>
      <h2 id="by-rule">Known issues by rule</h2>
      {!complete && <Notice tone="warn"><span className="badge warn">incomplete</span> From an analysis that could not read all of the code.</Notice>}
      <TableWrap>
        <table>
          <thead><tr><th>Rule</th><th className="num">Known issues</th><th className="num">New rule breaks</th><th className="num">Covered by exceptions</th><th className="num">Warnings</th></tr></thead>
          <tbody>
            {latest.rules.map((r) => (
              <tr key={r.id}><td><code>{r.id}</code> <span className="muted small">{r.type}</span></td><td className="num">{r.baseline}</td><td className="num">{r.new}</td><td className="num">{r.excepted}</td><td className="num">{r.warn}</td></tr>
            ))}
          </tbody>
        </table>
      </TableWrap>

      <h2>Known issues by area of your code</h2>
      <TableWrap>
        <table>
          <thead><tr><th>Area (module)</th><th className="num">Files</th><th className="num">Known issues</th></tr></thead>
          <tbody>
            {latest.modules.map((m) => (
              <tr key={m.name}><td><code>{m.name}</code></td><td className="num">{m.files}</td><td className="num">{m.debt}</td></tr>
            ))}
          </tbody>
        </table>
      </TableWrap>

      <h2 id="exceptions">Exceptions</h2>
      <p className="muted small">An exception switches a rule off for some files until a date.</p>
      {latest.exceptions.length === 0 ? (
        <Empty>No exceptions. Every rule applies to every file.</Empty>
      ) : (
        <TableWrap>
          <table>
            <thead><tr><th>Ends</th><th>Rule</th><th>Files</th><th>Owner</th></tr></thead>
            <tbody>
              {latest.exceptions.map((e, i) => (
                <tr key={i}>
                  <td>{e.expires < today ? <span className="badge bad">Ended</span> : <span className="badge">Until</span>} {e.expires}</td>
                  <td><code>{e.rule}</code></td>
                  <td>{e.file}</td>
                  <td className="muted">{e.owner}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </>
  );
}
