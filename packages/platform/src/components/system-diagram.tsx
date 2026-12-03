import { DIAGRAM, type DiagramEdge, type DiagramNode } from "@/lib/system-map";

const short = (name: string) => (name.length > 18 ? `${name.slice(0, 17)}…` : name);

/**
 * The organization's services and who uses whom, drawn on the server: grey arrows for the uses the map lists, red
 * dashed ones for calls found in code that it does not. A table below says the same for anyone who cannot see it.
 */
export function SystemDiagram({ nodes, edges, height, repoLabel }: { nodes: DiagramNode[]; edges: DiagramEdge[]; height: number; repoLabel: (repo: string) => string }) {
  const at = new Map(nodes.map((n) => [n.name, n]));
  const bad = edges.filter((e) => e.kind === "undeclared");
  return (
    <>
      <div className="figure">
        <svg role="img" aria-labelledby="system-diagram-title" viewBox={`-10 -10 ${DIAGRAM.width + 20} ${height}`} width="100%">
          <title id="system-diagram-title">{`${nodes.length} services, ${edges.length - bad.length} uses the map lists, and ${bad.length} it does not. The table below lists them.`}</title>
          <defs>
            <marker id="sys-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--muted)" />
            </marker>
            <marker id="sys-arrow-bad" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--bad)" />
            </marker>
          </defs>
          {edges.map((e) => {
            const a = at.get(e.from);
            const b = at.get(e.to);
            if (!a || !b) return null;
            const down = b.y >= a.y;
            const x1 = a.x + DIAGRAM.boxW / 2;
            const y1 = a.y + (down ? DIAGRAM.boxH : 0);
            const x2 = b.x + DIAGRAM.boxW / 2;
            const y2 = b.y + (down ? 0 : DIAGRAM.boxH);
            const red = e.kind === "undeclared";
            // A curve that leaves and arrives upright, so arrows into one box do not run along its edge.
            const dy = Math.max(24, Math.abs(y2 - y1) / 2) * (down ? 1 : -1);
            const d = `M ${x1} ${y1} C ${x1} ${y1 + dy} ${x2} ${y2 - dy} ${x2} ${y2}`;
            return (
              <g key={`${e.kind}\u0000${e.from}\u0000${e.to}`}>
                <title>{red ? `${e.from} calls ${e.to} ${e.count} time(s) the map does not allow${e.known ? `, ${e.known} of them known issues` : ""}` : `${e.from} uses ${e.to} over ${e.channels.join(", ")}`}</title>
                <path d={d} fill="none" stroke={red ? "var(--bad)" : "var(--muted)"} strokeWidth={red ? 3 : 1.2} strokeDasharray={red ? "7 4" : undefined} opacity={red ? 1 : 0.55} markerEnd={`url(#${red ? "sys-arrow-bad" : "sys-arrow"})`} />
              </g>
            );
          })}
          {nodes.map((n) => (
            <g key={n.name}>
              <title>{`${n.name}, in ${repoLabel(n.repo)}${n.domain ? `, domain ${n.domain}` : ""}`}</title>
              <rect x={n.x} y={n.y} width={DIAGRAM.boxW} height={DIAGRAM.boxH} rx={8} fill="var(--panel)" stroke={bad.some((e) => e.from === n.name) ? "var(--bad)" : "var(--line)"} />
              <text x={n.x + DIAGRAM.boxW / 2} y={n.y + DIAGRAM.boxH / 2 + (n.domain ? -2 : 4)} textAnchor="middle" fill="var(--text)" fontSize={12}>
                {short(n.name)}
              </text>
              {n.domain && (
                <text x={n.x + DIAGRAM.boxW / 2} y={n.y + DIAGRAM.boxH / 2 + 12} textAnchor="middle" fill="var(--muted)" fontSize={10}>
                  {short(n.domain)}
                </text>
              )}
            </g>
          ))}
          {/* The counts of calls the map does not allow, last, so that no box or line covers them. */}
          {bad.map((e) => {
            const a = at.get(e.from);
            const b = at.get(e.to);
            if (!a || !b) return null;
            const down = b.y >= a.y;
            const mx = (a.x + b.x) / 2 + DIAGRAM.boxW / 2;
            const my = (a.y + (down ? DIAGRAM.boxH : 0) + b.y + (down ? 0 : DIAGRAM.boxH)) / 2;
            return (
              <g key={`count\u0000${e.from}\u0000${e.to}`}>
                <title>{`${e.from} calls ${e.to} ${e.count} time(s) the map does not allow${e.known ? `, ${e.known} of them known issues` : ""}`}</title>
                <rect x={mx - 20} y={my - 11} width={40} height={22} rx={11} fill="var(--panel)" stroke="var(--bad)" />
                <text x={mx} y={my + 4} textAnchor="middle" fill="var(--bad)" fontSize={12} fontWeight={700}>{`✕ ${e.count}`}</text>
              </g>
            );
          })}
        </svg>
      </div>
      <table className="small">
        <thead>
          <tr>
            <th>From</th>
            <th>To</th>
            <th>How</th>
          </tr>
        </thead>
        <tbody>
          {edges.map((e) => (
            <tr key={`${e.kind}\u0000${e.from}\u0000${e.to}`}>
              <td>{e.from}</td>
              <td>{e.to}</td>
              <td>
                {e.kind === "uses" ? (
                  <>Uses its API over {e.channels.join(", ")}</>
                ) : (
                  <span className="badge bad">
                    {e.count} {e.count === 1 ? "call" : "calls"} the map does not allow{e.known ? `, ${e.known} known` : ""}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
