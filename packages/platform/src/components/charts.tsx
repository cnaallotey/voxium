"use client";

import { useId, useState } from "react";
import { SERIES } from "./chart-colors";

/**
 * Small charts for the analytics page, in plain SVG: thin marks, a recessive grid, a legend and direct labels for two
 * series, a tooltip on hover, and the same numbers as a table under each. Colours are passed in by role: blue for what
 * is fine or accepted, orange for what needs attention (validated together for colour blindness on the dark surface).
 */


const W = 640;
const H = 220;
const PAD = { l: 40, r: 16, t: 12, b: 26 };
const fmt = (n: number) => n.toLocaleString("en-US");
const niceMax = (v: number) => {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  return Math.ceil(v / p / (v / p > 5 ? 2 : 1)) * p * (v / p > 5 ? 2 : 1);
};
const shortDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function Legend({ items }: { items: Array<{ name: string; color: string }> }) {
  return (
    <div className="viz-legend">
      {items.map((s) => (
        <span key={s.name}>
          <i style={{ background: s.color }} aria-hidden="true" />
          {s.name}
        </span>
      ))}
    </div>
  );
}

function TableView({ head, rows }: { head: string[]; rows: Array<Array<string | number>> }) {
  return (
    <details className="viz-table">
      <summary>Show as a table</summary>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {head.map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j}>{typeof c === "number" ? fmt(c) : c}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/** Lines over days, with a crosshair and a tooltip for the day under the pointer. */
export function LineChart({ days, series, label, max: top }: { days: string[]; series: Array<{ name: string; color: string; values: number[] }>; label: string; /** The end of the scale, when it is not the data's to set. */ max?: number }) {
  const [at, setAt] = useState<number | null>(null);
  const id = useId();
  const max = top ?? niceMax(Math.max(1, ...series.flatMap((s) => s.values)));
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const x = (i: number) => PAD.l + (days.length > 1 ? (i / (days.length - 1)) * iw : iw / 2);
  const y = (v: number) => PAD.t + ih - (v / max) * ih;
  const ticks = [0, max / 2, max];
  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * iw;
    setAt(Math.max(0, Math.min(days.length - 1, Math.round((px / iw) * (days.length - 1)))));
  };
  return (
    <figure className="viz">
      <Legend items={series} />
      <div className="viz-frame">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby={`${id}-t`} preserveAspectRatio="none">
          <title id={`${id}-t`}>{label}</title>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} className="viz-grid" />
              <text x={PAD.l - 8} y={y(t) + 4} textAnchor="end" className="viz-axis">
                {fmt(Math.round(t))}
              </text>
            </g>
          ))}
          {[0, Math.floor((days.length - 1) / 2), days.length - 1].map((i) => (
            <text key={i} x={x(i)} y={H - 6} textAnchor={i === 0 ? "start" : i === days.length - 1 ? "end" : "middle"} className="viz-axis">
              {shortDay(days[i])}
            </text>
          ))}
          {series.map((s) => (
            <polyline key={s.name} points={s.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ")} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          ))}
          {at !== null && (
            <g>
              <line x1={x(at)} x2={x(at)} y1={PAD.t} y2={PAD.t + ih} className="viz-cross" vectorEffect="non-scaling-stroke" />
              {series.map((s) => (
                <circle key={s.name} cx={x(at)} cy={y(s.values[at])} r={4.5} fill={s.color} className="viz-dot" />
              ))}
            </g>
          )}
          <rect x={PAD.l} y={PAD.t} width={iw} height={ih} fill="transparent" onPointerMove={onMove} onPointerLeave={() => setAt(null)} />
        </svg>
        {at !== null && (
          <div className="viz-tip" style={{ left: `${(x(at) / W) * 100}%` }} role="status">
            <strong>{shortDay(days[at])}</strong>
            {series.map((s) => (
              <span key={s.name}>
                <i style={{ background: s.color }} aria-hidden="true" />
                {s.name}: {fmt(s.values[at])}
              </span>
            ))}
          </div>
        )}
      </div>
      <TableView head={["Day", ...series.map((s) => s.name)]} rows={days.map((d, i) => [d, ...series.map((s) => s.values[i])]).filter((_, i) => i % 7 === (days.length - 1) % 7)} />
    </figure>
  );
}

/** Stacked bars a week, a 2px gap between the parts, a tooltip on each bar. */
export function StackedBars({ labels, series, label }: { labels: string[]; series: Array<{ name: string; color: string; values: number[] }>; label: string }) {
  const [at, setAt] = useState<number | null>(null);
  const id = useId();
  const totals = labels.map((_, i) => series.reduce((n, s) => n + s.values[i], 0));
  const max = niceMax(Math.max(1, ...totals));
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const slot = iw / labels.length;
  const bw = Math.min(28, slot * 0.6);
  const y = (v: number) => (v / max) * ih;
  return (
    <figure className="viz">
      <Legend items={series} />
      <div className="viz-frame">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby={`${id}-t`}>
          <title id={`${id}-t`}>{label}</title>
          {[0, max / 2, max].map((t) => (
            <g key={t}>
              <line x1={PAD.l} x2={W - PAD.r} y1={PAD.t + ih - y(t)} y2={PAD.t + ih - y(t)} className="viz-grid" />
              <text x={PAD.l - 8} y={PAD.t + ih - y(t) + 4} textAnchor="end" className="viz-axis">
                {fmt(Math.round(t))}
              </text>
            </g>
          ))}
          {labels.map((l, i) => {
            const cx = PAD.l + slot * i + slot / 2;
            let base = PAD.t + ih;
            return (
              <g key={l} onPointerEnter={() => setAt(i)} onPointerLeave={() => setAt(null)} className={at === null || at === i ? "" : "viz-dim"}>
                <rect x={PAD.l + slot * i} y={PAD.t} width={slot} height={ih} fill="transparent" />
                {series.map((s, k) => {
                  const h = y(s.values[i]);
                  if (!h) return null;
                  const top = base - h;
                  const gap = k > 0 && base < PAD.t + ih ? 2 : 0;
                  const r = <rect key={s.name} x={cx - bw / 2} y={top} width={bw} height={Math.max(0, h - gap)} rx={k === series.length - 1 || totals[i] === s.values[i] ? 4 : 0} fill={s.color} />;
                  base = top;
                  return r;
                })}
                {(i === 0 || i === labels.length - 1 || i % 3 === 0) && (
                  <text x={cx} y={H - 6} textAnchor="middle" className="viz-axis">
                    {shortDay(l)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        {at !== null && (
          <div className="viz-tip" style={{ left: `${((PAD.l + slot * at + slot / 2) / W) * 100}%` }} role="status">
            <strong>Week of {shortDay(labels[at])}</strong>
            {series.map((s) => (
              <span key={s.name}>
                <i style={{ background: s.color }} aria-hidden="true" />
                {s.name}: {fmt(s.values[at])}
              </span>
            ))}
          </div>
        )}
      </div>
      <TableView head={["Week of", ...series.map((s) => s.name)]} rows={labels.map((l, i) => [l, ...series.map((s) => s.values[i])])} />
    </figure>
  );
}

/** A ranked list as horizontal bars: one series, so no legend; the number is written at each bar's end. */
export function RankBars({ items, color = SERIES.alert, unit }: { items: Array<{ name: string; value: number; href?: string; note?: string }>; color?: string; unit: string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (!items.length) return <p className="muted small">Nothing to show yet.</p>;
  return (
    <ol className="viz-rank">
      {items.map((it) => (
        <li key={it.name} title={`${it.name}: ${fmt(it.value)} ${unit}${it.note ? ` (${it.note})` : ""}`}>
          <span className="viz-rank-name">{it.href ? <a href={it.href}>{it.name}</a> : <code>{it.name}</code>}</span>
          <span className="viz-rank-bar">
            <i style={{ width: `${Math.max(2, (it.value / max) * 100)}%`, background: color }} aria-hidden="true" />
          </span>
          <span className="viz-rank-value">{fmt(it.value)}</span>
        </li>
      ))}
    </ol>
  );
}
