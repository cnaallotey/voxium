import type { CSSProperties, ReactNode } from "react";

/*
 * A small kit for isometric scenes drawn in SVG: blocks, database cylinders, wires on the floor with packets running
 * along them, and red barriers where a call is stopped. A scene is laid out on a floor plan (x runs down to the right,
 * y down to the left, z up) and projected here; `at` turns a point on the picture back into the plan, so a scene can be
 * placed by where things should appear. Colours, motion and the entrance live in iso.css. Numbers are rounded so the
 * server and the browser draw the same thing.
 */

const K = 0.866;
const r1 = (n: number) => Math.round(n * 10) / 10;

export type Tone = "paper" | "hot" | "ok" | "bad" | "butter";
type Pt = [number, number, number];

/** A point on the floor plan, projected onto the picture. */
export const iso = (x: number, y: number, z = 0): [number, number] => [r1((x - y) * K), r1((x + y) * 0.5 - z)];

/** The point on the floor plan that appears at (X, Y) on the picture. */
export const at = (X: number, Y: number): [number, number] => [r1((X / K + 2 * Y) / 2), r1((2 * Y - X / K) / 2)];

const poly = (ps: Pt[]) => ps.map(([x, y, z]) => iso(x, y, z).join(",")).join(" ");
const vars = (v: Record<string, string | number>) => v as CSSProperties;

export type Box = { cx: number; cy: number; w: number; d: number };

/**
 * A box standing on the floor (or at height `z`), centred on (cx, cy) of the plan, with its name printed on the top or
 * on the front face. `i` orders the entrance.
 */
export function Block({
  cx,
  cy,
  z = 0,
  w,
  d,
  h,
  tone = "paper",
  label,
  sub,
  face = "top",
  size = 15,
  i = 0,
  className,
}: Box & { z?: number; h: number; tone?: Tone; label?: string; sub?: string; face?: "top" | "front"; size?: number; i?: number; className?: string }) {
  const x = cx - w / 2;
  const y = cy - d / 2;
  const t = z + h;
  let text: ReactNode = null;
  if (label) {
    // The top face maps (u, v) to (x + u, y + v); the front face maps (u, v) to (x + u, y + d) at height t - v.
    const [ox, oy] = face === "top" ? iso(x, y, t) : iso(x, y + d, t);
    const m = face === "top" ? `matrix(${K} 0.5 ${-K} 0.5 ${ox} ${oy})` : `matrix(${K} 0.5 0 1 ${ox} ${oy})`;
    const mid = face === "top" ? d / 2 : h / 2;
    text = (
      <g transform={m}>
        <text x={w / 2} y={r1(sub ? mid - size * 0.12 : mid + size * 0.34)} textAnchor="middle" className="iso-name" fontSize={size}>
          {label}
        </text>
        {sub && (
          <text x={w / 2} y={r1(mid + size * 0.86)} textAnchor="middle" className="iso-sub" fontSize={r1(size * 0.62)}>
            {sub}
          </text>
        )}
      </g>
    );
  }
  return (
    <g className={`iso-block tone-${tone}${className ? ` ${className}` : ""}`} style={vars({ "--i": i })}>
      <polygon
        className="f-l"
        points={poly([
          [x, y + d, t],
          [x + w, y + d, t],
          [x + w, y + d, z],
          [x, y + d, z],
        ])}
      />
      <polygon
        className="f-r"
        points={poly([
          [x + w, y, t],
          [x + w, y + d, t],
          [x + w, y + d, z],
          [x + w, y, z],
        ])}
      />
      <polygon
        className="f-t"
        points={poly([
          [x, y, t],
          [x + w, y, t],
          [x + w, y + d, t],
          [x, y + d, t],
        ])}
      />
      {text}
    </g>
  );
}

/** A database: a cylinder standing on the floor, with its name on the lid. */
export function Cylinder({
  cx,
  cy,
  r,
  h,
  tone = "paper",
  label,
  sub,
  i = 0,
}: {
  cx: number;
  cy: number;
  r: number;
  h: number;
  tone?: Tone;
  label?: string;
  sub?: string;
  i?: number;
}) {
  const [X, Yb] = iso(cx, cy, 0);
  const Yt = r1(Yb - h);
  const rx = r1(r * 1.2247);
  const ry = r1(r * 0.7071);
  const band = r1(Yt + h * 0.45);
  return (
    <g className={`iso-block tone-${tone}`} style={vars({ "--i": i })}>
      <path className="f-l" d={`M${r1(X - rx)} ${Yt}V${Yb}A${rx} ${ry} 0 0 0 ${X} ${r1(Yb + ry)}V${r1(Yt + ry)}A${rx} ${ry} 0 0 1 ${r1(X - rx)} ${Yt}Z`} />
      <path className="f-r" d={`M${X} ${r1(Yt + ry)}V${r1(Yb + ry)}A${rx} ${ry} 0 0 0 ${r1(X + rx)} ${Yb}V${Yt}A${rx} ${ry} 0 0 1 ${X} ${r1(Yt + ry)}Z`} />
      <path className="iso-band" d={`M${r1(X - rx)} ${band}A${rx} ${ry} 0 0 0 ${r1(X + rx)} ${band}`} />
      <ellipse className="f-t" cx={X} cy={Yt} rx={rx} ry={ry} />
      {label && (
        <g transform={`matrix(1 0 0 ${r1(ry / rx)} ${X} ${Yt})`}>
          <text y={sub ? -3 : 5} textAnchor="middle" className="iso-name" fontSize="17">
            {label}
          </text>
          {sub && (
            <text y="15" textAnchor="middle" className="iso-sub" fontSize="10.5">
              {sub}
            </text>
          )}
        </g>
      )}
    </g>
  );
}

/** Where a straight wire from the middle of `a` to the middle of `b` leaves `a` and reaches `b`, with a little room. */
export function between(a: Box, b: Box, gap = 8): [[number, number], [number, number]] {
  const dx = b.cx - a.cx;
  const dy = b.cy - a.cy;
  const len = Math.hypot(dx, dy) || 1;
  const out = (box: Box) => Math.min(box.w / 2 / Math.abs(dx || 1e-9), box.d / 2 / Math.abs(dy || 1e-9)) * len + gap;
  const sa = out(a);
  const sb = out(b);
  return [
    [a.cx + (dx / len) * sa, a.cy + (dy / len) * sa],
    [b.cx - (dx / len) * sb, b.cy - (dy / len) * sb],
  ];
}

const pathOf = (ps: Array<[number, number, number?]>) =>
  ps
    .map(([x, y, z], k) => {
      const [X, Y] = iso(x, y, z ?? 0);
      return `${k ? "L" : "M"}${X} ${Y}`;
    })
    .join("");

/**
 * A wire along the floor (or through the air, with z), with packets running along it. `bad` stops it at a red barrier
 * partway, where its packet hits and flashes the barrier; `own` is a dotted line for who owns what.
 */
export function Wire({
  from,
  to,
  via = [],
  kind = "ok",
  stop = 0.56,
  dur = 2.8,
  delay = 0,
  packets = 1,
}: {
  from: [number, number, number?];
  to: [number, number, number?];
  via?: Array<[number, number, number?]>;
  kind?: "ok" | "bad" | "own";
  stop?: number;
  dur?: number;
  delay?: number;
  packets?: number;
}) {
  if (kind === "bad") {
    const [x1, y1, z1 = 0] = from;
    const [x2, y2, z2 = 0] = to;
    const len = Math.hypot(x2 - x1, y2 - y1) || 1;
    const mx = x1 + (x2 - x1) * stop;
    const my = y1 + (y2 - y1) * stop;
    const mz = z1 + (z2 - z1) * stop;
    // The packet stops at the near face of the barrier, a small red block across the wire.
    const back = 15 / len;
    const hit: [number, number, number] = [mx - (x2 - x1) * back, my - (y2 - y1) * back, mz];
    return (
      <g className="iso-cut" style={vars({ "--dur": `${dur}s`, "--delay": `${delay}s` })}>
        <path className="iso-wire bad" d={pathOf([from, to])} />
        <path className="iso-pkt bad" d={pathOf([from, hit])} pathLength={100} strokeDashoffset={3} />
        <Block cx={r1(mx)} cy={r1(my)} z={mz} w={20} d={20} h={28} tone="bad" className="iso-wall" />
      </g>
    );
  }
  const d = pathOf([from, ...via, to]);
  return (
    <g style={vars({ "--dur": `${dur}s` })}>
      <path className={`iso-wire ${kind}`} d={d} markerEnd={kind === "ok" ? "url(#iso-arrow)" : undefined} />
      {kind === "ok" &&
        Array.from({ length: packets }, (_, k) => (
          <path key={k} className="iso-pkt" d={d} pathLength={100} strokeDashoffset={3} style={vars({ "--delay": `${r1(delay + (dur / packets) * k)}s` })} />
        ))}
    </g>
  );
}

/** A label standing upright at a point of the plan, on a halo of the card's colour so it reads over lines. */
export function Tag({
  x,
  y,
  z = 0,
  dx = 0,
  dy = 0,
  children,
  tone,
  anchor = "middle",
}: {
  x: number;
  y: number;
  z?: number;
  dx?: number;
  dy?: number;
  children: string;
  tone?: "bad";
  anchor?: "start" | "middle" | "end";
}) {
  const [X, Y] = iso(x, y, z);
  return (
    <text x={r1(X + dx)} y={r1(Y + dy)} textAnchor={anchor} className={`iso-tag${tone ? ` ${tone}` : ""}`}>
      {children}
    </text>
  );
}

/** The arrow head the wires end in. Put once in each scene. */
export function IsoDefs() {
  return (
    <defs>
      <marker id="iso-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M0 0L10 5L0 10z" className="iso-head" />
      </marker>
    </defs>
  );
}
