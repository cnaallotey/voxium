"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "./marketing";
import { Mark } from "./mark";

/*
 * The hero picture: the Voxium dashboard of an example repository, running. Once it is on screen, a pull request comes in
 * every few seconds and the page reacts to it the way the real dashboard would: the check lands at the top of Live checks,
 * the week's count ticks up, a blocked import adds a bar and flags the services layer, a rule change waits for approval,
 * and paid-off debt brings Accepted debt down. Every number is example data, and the picture says so to screen readers.
 * People who ask for less motion get the first frame, still.
 */

type Verdict = "bad" | "warn" | "ok";
type Event = {
  pr: number;
  text: string;
  verdict: Verdict;
  label: string;
  effect?: "block" | "propose" | "approve" | "debt";
};

const EVENTS: Event[] = [
  {
    pr: 483,
    text: "web/cart.tsx → data/orders.ts",
    verdict: "bad",
    label: "Blocked",
    effect: "block",
  },
  {
    pr: 484,
    text: "services/tax.ts uses pricing",
    verdict: "ok",
    label: "Passes",
  },
  {
    pr: 485,
    text: "Proposal: api may call events",
    verdict: "warn",
    label: "Needs approval",
    effect: "propose",
  },
  {
    pr: 486,
    text: "ui/Checkout → billing/internal",
    verdict: "bad",
    label: "Blocked",
    effect: "block",
  },
  {
    pr: 487,
    text: "services no longer import ui",
    verdict: "ok",
    label: "Debt paid",
    effect: "debt",
  },
  { pr: 488, text: "data/users.ts uses pg", verdict: "ok", label: "Passes" },
  {
    pr: 489,
    text: "orders ↔ billing would form a cycle",
    verdict: "bad",
    label: "Blocked",
    effect: "block",
  },
  {
    pr: 490,
    text: "rules v35 approved by a Team Leader",
    verdict: "ok",
    label: "Merged",
    effect: "approve",
  },
];

const FIRST: Array<Event & { id: number }> = [
  {
    id: -1,
    pr: 482,
    text: "services/billing.ts → ui/Button",
    verdict: "bad",
    label: "Blocked",
  },
  {
    id: -2,
    pr: 481,
    text: "CLAUDE.md block changed",
    verdict: "warn",
    label: "Needs approval",
  },
  {
    id: -3,
    pr: 479,
    text: "data/orders.ts uses pg",
    verdict: "ok",
    label: "Passes",
  },
  {
    id: -4,
    pr: 478,
    text: "rules v34 approved by a Team Leader",
    verdict: "ok",
    label: "Merged",
  },
];

const CHECKS = [42, 55, 38, 61, 70, 52, 66, 81, 74, 90, 68, 85, 96, 88, 79, 102, 94, 110];
const DEBT = [31, 29, 28, 27, 24, 24, 22, 20, 19, 17, 15, 14, 12, 11, 10, 9];
const BARS = [4, 7, 3, 9, 6, 2, 8, 5, 6, 3, 7, 4];
const TICK_MS = 4200;

/** `name` names the gradient: fixed, so the server and the browser render the same id. */
function Spark({ name, values, w = 220, h = 64 }: { name: string; values: number[]; w?: number; h?: number }) {
  const max = Math.max(...values);
  const min = Math.min(...values);
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - 6 - ((v - min) / (max - min || 1)) * (h - 12)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const id = `pm-spark-${name}`;
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0.35" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path className="fill" d={`${line} L${w},${h} L0,${h} Z`} fill={`url(#${id})`} />
      <path className="line" d={line} fill="none" stroke="currentColor" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** A number that counts to its value: from 0 when it first shows, then from wherever it was. */
function Count({ value, on }: { value: number; on: boolean }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  const first = useRef(true);
  useEffect(() => {
    if (!on) return;
    const start = performance.now();
    const a = first.current ? 0 : from.current;
    const dur = first.current ? 1400 : 600;
    first.current = false;
    let raf = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / dur);
      const v = Math.round(a + (value - a) * (1 - (1 - k) ** 3));
      from.current = v;
      setShown(v);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, on]);
  return <>{shown.toLocaleString("en-US")}</>;
}

/** A short flash over a card; a new key starts it again. */
function Flash({ id, tone = "sig" }: { id: number; tone?: "sig" | "bad" }) {
  return id > 0 ? <i key={id} className={`pm-flash ${tone}`} aria-hidden="true" /> : null;
}

export function ProductMock() {
  const ref = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState(false);
  const [n, setN] = useState(0);
  const [live, setLive] = useState(FIRST);
  const [checks, setChecks] = useState({ total: 1284, spark: CHECKS });
  const [blocked, setBlocked] = useState({
    total: 37,
    bars: BARS.map((v, i) => ({ id: i, v })),
  });
  const [debt, setDebt] = useState({ total: 9, spark: DEBT });
  const [waiting, setWaiting] = useState(3);
  const [flash, setFlash] = useState({
    blocked: 0,
    debt: 0,
    waiting: 0,
    layer: 0,
  });

  // Start once the picture is on screen; pause while it is not.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const view = new IntersectionObserver(([e]) => setOn(e.isIntersecting), {
      threshold: 0.2,
    });
    view.observe(el);
    return () => view.disconnect();
  }, []);

  useEffect(() => {
    if (!on || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => setN((k) => k + 1), TICK_MS);
    return () => window.clearInterval(timer);
  }, [on]);

  // One pull request a tick.
  useEffect(() => {
    if (n === 0) return;
    const e = EVENTS[(n - 1) % EVENTS.length];
    const loop = Math.floor((n - 1) / EVENTS.length);
    setLive((rows) => [{ ...e, pr: e.pr + loop * EVENTS.length, id: n }, ...rows].slice(0, 4));
    setChecks((c) => {
      const last = c.spark[c.spark.length - 1];
      const next = Math.max(40, Math.min(130, last + Math.round(Math.sin(n * 1.7) * 18 + 4)));
      return {
        total: c.total + 1 + (n % 3),
        spark: [...c.spark.slice(1), next],
      };
    });
    if (e.effect === "block") {
      setBlocked((b) => ({
        total: b.total + 1,
        bars: [...b.bars.slice(1), { id: 100 + n, v: 4 + ((n * 7) % 6) }],
      }));
      setFlash((f) => ({ ...f, blocked: n, layer: n }));
    }
    if (e.effect === "propose") {
      setWaiting((w) => Math.min(9, w + 1));
      setFlash((f) => ({ ...f, waiting: n }));
    }
    if (e.effect === "approve") setWaiting((w) => Math.max(1, w - 1));
    if (e.effect === "debt") {
      // Paid-off debt goes down to 4 and then stays there, so the loop never runs out of it.
      setDebt((d) => (d.total > 4 ? { total: d.total - 1, spark: [...d.spark.slice(1), d.total - 1] } : d));
      setFlash((f) => ({ ...f, debt: n }));
    }
  }, [n]);

  return (
    <div
      ref={ref}
      className={`pm${on ? " on" : ""}`}
      role="img"
      aria-label="Example of the Voxium dashboard: checks this week, blocked imports, accepted debt going down, a layer diagram and live pull request checks"
    >
      <div className="pm-top">
        <span className="pm-brand">
          <Mark size={16} /> Voxium
        </span>
        <span className="pm-tabs">
          <b>Overview</b>
          <span>Checks</span>
          <span>Drift</span>
          <span>Diagram</span>
          <span>Proposals</span>
        </span>
        <span className="pm-user">
          <i />
          acme
        </span>
      </div>
      <div className="pm-body">
        <aside className="pm-side">
          <p>Repositories</p>
          <span className="on">
            <Icon name="branch" size={14} /> acme/shop <em key={waiting}>{waiting}</em>
          </span>
          <span>
            <Icon name="branch" size={14} /> acme/api
          </span>
          <span>
            <Icon name="branch" size={14} /> acme/web
          </span>
          <span>
            <Icon name="branch" size={14} /> acme/mobile
          </span>
          <p>Organization</p>
          <span>
            <Icon name="shield" size={14} /> Rule set v12
          </span>
          <span>
            <Icon name="file" size={14} /> Audit log
          </span>
        </aside>
        <div className="pm-main">
          <div className="pm-title">
            <div>
              <h4>Architecture overview</h4>
              <p>acme/shop · main · rules v34</p>
            </div>
            <span className="pm-pill">
              <i /> voxium/rules required
            </span>
          </div>
          <div className="pm-kpis">
            <div className="pm-card">
              <p>Checks this week</p>
              <strong>
                <Count value={checks.total} on={on} />
              </strong>
              <small>
                <Icon name="arrowUpRight" size={12} /> 18% vs last week
              </small>
              <Spark name="checks" values={checks.spark} />
            </div>
            <div className="pm-card">
              <Flash id={flash.blocked} tone="bad" />
              <p>Imports blocked</p>
              <strong>
                <Count value={blocked.total} on={on} />
              </strong>
              <small>before they reached main</small>
              <div className="pm-bars" aria-hidden="true">
                {blocked.bars.map((b, i) => (
                  <i key={b.id} className={b.id >= 100 ? "new" : undefined} style={{ height: `${b.v * 10}%`, ["--b" as string]: i + 1 }} />
                ))}
              </div>
            </div>
            <div className="pm-card hot">
              <Flash id={flash.debt} />
              <p>Accepted debt</p>
              <strong>
                <Count value={debt.total} on={on} />
              </strong>
              <small>down from 31 in {16 + (9 - debt.total)} merges</small>
              <Spark name="debt" values={debt.spark} />
            </div>
            <div className="pm-card glass">
              <Flash id={flash.waiting} />
              <p>Waiting for you</p>
              <strong key={waiting} className="pm-tick">
                {waiting}
              </strong>
              <small>rule {waiting === 1 ? "change" : "changes"} to approve</small>
              <span className="pm-go">
                <Icon name="arrow" size={14} />
              </span>
            </div>
          </div>
          <div className="pm-row">
            <div className="pm-card pm-flow">
              <div className="pm-card-head">
                <p>Layers</p>
                <span>View diagram</span>
              </div>
              <div className="pm-layers">
                {[
                  ["ui", "src/ui/**", "412 files"],
                  ["services", "src/services/**", "236 files"],
                  ["data", "src/data/**", "118 files"],
                ].map(([name, glob, files]) => (
                  <div key={name} className="pm-layer">
                    {name === "services" && <Flash id={flash.layer} tone="bad" />}
                    <b>{name}</b>
                    <span>{glob}</span>
                    <em>{files}</em>
                  </div>
                ))}
                <svg className="pm-edges" viewBox="0 0 40 150" aria-hidden="true">
                  <path d="M20 30 V 70" />
                  <path d="M20 80 V 120" />
                  <path className="bad" d="M30 120 C 44 90, 44 60, 30 30" />
                  <circle key={flash.layer} className={flash.layer ? "pm-bolt" : "pm-bolt idle"} r="3" />
                </svg>
              </div>
            </div>
            <div className="pm-card pm-live">
              <div className="pm-card-head">
                <p>Live checks</p>
                <span>
                  <i /> live
                </span>
              </div>
              <ul>
                {live.map((r) => (
                  <li key={r.id} className={r.id > 0 ? "in" : undefined}>
                    <span className={`dot ${r.verdict}`} />
                    <span className="pm-live-t">
                      #{r.pr} {r.text}
                    </span>
                    <em>{r.label}</em>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
