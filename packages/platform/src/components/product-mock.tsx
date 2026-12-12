"use client";

import { animate, createTimeline, createTimer, onScroll, stagger, svg, waapi } from "animejs";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { EASE, REDUCED, SWAY, all, light, useMotion } from "@/lib/motion";
import { Icon } from "./marketing";
import { Mark } from "./mark";

/*
 * The hero picture: the Voxium dashboard of an example repository, running. Once it is on screen, a pull request comes in
 * every few seconds and the page reacts to it the way the real dashboard would: the check lands at the top of Live checks,
 * the week's count ticks up, a blocked import adds a bar and flags the services layer, a rule change waits for approval,
 * and paid-off debt brings Accepted debt down. Every number is example data, and the picture says so to screen readers.
 * All of it moves with anime.js. People who ask for less motion get the first frame, still.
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
  const at = useRef({ v: value });
  const first = useRef(true);
  useEffect(() => {
    if (!on) return;
    if (first.current) at.current.v = 0;
    const count = animate(at.current, {
      v: value,
      duration: first.current ? 1400 : 600,
      ease: "out(3)",
      modifier: Math.round,
      onUpdate: () => setShown(at.current.v),
    });
    first.current = false;
    return () => {
      count.pause();
    };
  }, [value, on]);
  return <>{shown.toLocaleString("en-US")}</>;
}

/** A short flash over a card; a new key starts it again, and the tick that made it fades it out. */
function Flash({ id, tone = "sig" }: { id: number; tone?: "sig" | "bad" }) {
  return id > 0 ? <i key={id} data-n={id} className={`pm-flash ${tone}`} aria-hidden="true" /> : null;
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

  // The picture's own motion: it opens the first time it is seen, and its loops run only while it is on screen.
  useMotion(ref, (_scope, root) => {
    const el = root as HTMLDivElement;
    const intro = createTimeline({ defaults: { ease: EASE } });
    for (const line of all<SVGPathElement>(el, ".spark .line")) intro.add(svg.createDrawable(line), { draw: ["0 0", "0 1"], duration: 2200 }, 600);
    intro
      .add(all(el, ".spark .fill"), { opacity: [0, 1], duration: 1200, ease: "outQuad" }, 1400)
      .add(all(el, ".pm-bars i"), { scaleY: [0, 1], duration: 900 }, stagger(60, { start: 1200 }))
      .add(all(el, ".pm-live li"), { opacity: [0, 1], x: [-12, 0], duration: 700 }, stagger(200, { start: 1600 }))
      .add(all(el, ".pm-tick, .pm-side em"), { opacity: [0, 1], y: ["35%", "0%"], duration: 500 }, 300);

    const loops = [
      intro,
      waapi.animate(all(el, ".pm-card-head span i"), { opacity: [1, 0.3, 1], duration: 1600, ease: SWAY, loop: true }),
      waapi.animate(all(el, ".pm-edges path.bad"), { strokeDashoffset: [0, -16], duration: 1200, ease: "linear", loop: true }),
      // The glass breathing and the light along the top edge repaint the window each frame, so phones skip them.
      ...(light()
        ? []
        : [
            waapi.animate(all(el, ".pm-card.glass"), { filter: ["saturate(1) brightness(1)", "saturate(1.2) brightness(1.08)"], duration: 3000, ease: SWAY, loop: true, alternate: true }),
            animate(el, { "--edge-x": ["-30%", "100%"], "--edge-o": [0, 1, 1, 1, 1, 1, 0], duration: 6000, delay: 1500, ease: "inOutSine", loop: true }),
          ]),
      // The tab highlight steps through the tabs, resting on each.
      animate(all(el, ".pm-tabs"), {
        "--tab-x": [0, 88, 176, 264, 352, 0].flatMap((x, i) => (i ? [{ to: `${x}px`, duration: 480, ease: EASE }, { to: `${x}px`, duration: i < 5 ? 1920 : 0 }] : [{ to: "0px", duration: 1920 }])),
        delay: 2000,
        loop: true,
      }),
      // The newest live check sends out a ring now and then.
      createTimer({
        duration: 2000,
        delay: 2500,
        loop: true,
        onLoop: () => {
          const dot = el.querySelector(".pm-live li:first-child .dot");
          if (dot) animate(dot, { boxShadow: ["0 0 0 0 rgba(255, 107, 94, 0.6)", "0 0 0 10px rgba(255, 107, 94, 0)"], duration: 2000, ease: "outQuad" });
        },
      }),
    ];
    for (const l of loops) l.pause();
    onScroll({
      target: el,
      enter: "end 20%",
      leave: "start 80%",
      onEnter: () => {
        setOn(true);
        loops.forEach((l) => l.resume());
      },
      onLeave: () => {
        setOn(false);
        loops.forEach((l) => l.pause());
      },
    });
  });

  // A pull request every few seconds while the picture is on screen.
  useEffect(() => {
    if (!on || window.matchMedia(REDUCED).matches) return;
    const tick = createTimer({ duration: TICK_MS, loop: true, onLoop: () => setN((k) => k + 1) });
    return () => {
      tick.revert();
    };
  }, [on]);

  // What the last pull request changed comes in, before it is painted: the new row, bar, flash, count and signal.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || n === 0) return;
    const row = el.querySelector(".pm-live li.in:first-child");
    if (row) animate(row, { opacity: [0, 1], maxHeight: ["0px", "60px"], paddingBottom: ["0px", "10px"], y: [-10, 0], duration: 700, ease: EASE });
    for (const bar of all(el, `.pm-bars i[data-id="${100 + n}"]`)) animate(bar, { scaleY: [0, 1], duration: 700, ease: EASE });
    for (const f of all(el, `.pm-flash[data-n="${n}"]`)) animate(f, { opacity: [1, 0], duration: 1400, ease: "outQuad" });
    for (const t of all(el, `.pm-tick[data-n="${n}"], .pm-side em[data-n="${n}"]`)) animate(t, { opacity: [0, 1], y: ["35%", "0%"], duration: 500, ease: EASE });
    const bolt = el.querySelector(`.pm-bolt[data-n="${n}"]`);
    const path = el.querySelector(".pm-edges path.bad");
    if (bolt && path) {
      animate(bolt, { ...svg.createMotionPath(path), duration: 1100, ease: EASE });
      animate(bolt, { opacity: [{ to: 1, duration: 880 }, { to: 0, duration: 220 }] });
    }
  }, [n]);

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
      className="pm"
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
            <Icon name="branch" size={14} /> acme/shop <em key={waiting} data-n={n}>
              {waiting}
            </em>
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
                {blocked.bars.map((b) => (
                  <i key={b.id} data-id={b.id} className={b.id >= 100 ? "new" : undefined} style={{ height: `${b.v * 10}%` }} />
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
              <strong key={waiting} className="pm-tick" data-n={n}>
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
                  <circle key={flash.layer} data-n={flash.layer} className={flash.layer ? "pm-bolt" : "pm-bolt idle"} r="3" />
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
