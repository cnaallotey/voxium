"use client";

import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { Character, f1, FeltDefs, seeded, W, type CastName, type Ids } from "./felt-kit";
import { SETS, type SetName } from "./felt-sets";

export type { CastName } from "./felt-kit";
export type { SetName } from "./felt-sets";

/** How tall each of the cast stands, before scaling. */
const TALL: Record<CastName, number> = { vox: 225, bit: 172, loop: 130, tag: 190, note: 96 };

/*
 * The felt cast of the public site, in a setting (felt-sets.tsx): on a branch, on clouds, on shelves, at a garden gate
 * or on a hill. Each character is a soft toy drawn in SVG (felt-kit.tsx):
 *
 *   vox   the layers of an architecture, stacked like the three bars of the logo; hovered, they lift apart
 *   bit   a coding agent, with an antenna
 *   loop  the check on every pull request, a ring
 *   tag   a rule, with a stitched tick
 *   note  a proposal, sealed until a person approves it
 *
 * They breathe, blink and watch the pointer; hovered or clicked, one hops and smiles. They only move while on screen and
 * hold still for people who ask for less motion. Decoration only, hidden from screen readers.
 */

/**
 * A cast in a setting. `name` keeps the SVG ids apart when there is more than one scene on a page; it must be fixed so
 * the server and the browser agree. `labels` names the shelves.
 */
export function FeltScene({
  name,
  cast,
  set = "branch",
  labels,
  className,
  children,
}: {
  name: string;
  cast: CastName[];
  set?: SetName;
  labels?: string[];
  className?: string;
  children?: ReactNode;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const id: Ids = (s) => `felt-${name}-${s}`;
  const rand = seeded(name.length * 97 + cast.length);
  const { h, back, stands, front, sky = h } = SETS[set]({ id, cast, rand, labels });
  // The highest point anything must reach: the tallest of the cast with room to hop, or the setting's own sky. The
  // scene is never drawn shorter than from there down (sheets.css, --felt-k), so a crop only takes empty sky, and the
  // scene is clipped to its box so nothing draws over the text around it.
  const reach = Math.min(sky, ...cast.map((c, i) => stands[i].y - TALL[c] * (stands[i].s ?? 0.92) * (c === "vox" ? 0.89 : 1) - 40));
  const k = (h - Math.max(0, reach)) / W;

  useFeltLife(ref);

  return (
    <div className={`felt-scene felt-set-${set}${className ? ` ${className}` : ""}`} style={{ ["--felt-k" as string]: k.toFixed(3) }}>
      {children}
      <svg ref={ref} className="felt" viewBox={`0 0 ${W} ${h}`} preserveAspectRatio="xMidYMax slice" aria-hidden="true">
        <FeltDefs id={id} />
        {back}
        {cast.map((c, i) => {
          const st = stands[i];
          const s = (st.s ?? 0.92) * (c === "vox" ? 0.89 : 1);
          return (
            <g key={c} className={st.keeper ? "felt-keeper" : undefined} transform={`translate(${f1(st.x)} ${f1(st.y)}) scale(${s.toFixed(3)})`}>
              <ellipse cx="0" cy="-4" rx={c === "vox" ? 100 : 60} ry="9" fill="#000" opacity="0.28" filter={`url(#${id("blur")})`} />
              <g className={`felt-char felt-${c}`} style={{ ["--i" as string]: i }}>
                <g className="felt-hop">
                  <g className="felt-bob" style={{ animationDelay: `${-i * 0.7}s` }}>
                    <Character id={id} name={c} />
                  </g>
                </g>
              </g>
            </g>
          );
        })}
        {front}
      </svg>
    </div>
  );
}

/**
 * Brings a felt SVG to life: each character blinks now and then, watches the pointer and hops when clicked; the cast pops
 * up the first time it is seen, and everything only moves while it is on screen (sheets.css).
 */
function useFeltLife(ref: RefObject<SVGSVGElement | null>) {
useEffect(() => {
  const svg = ref.current;
  if (!svg) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  const chars = Array.from(svg.querySelectorAll<SVGGElement>(".felt-char"));
  let seen = false;
  const timers: number[] = [];

  const blink = (el: SVGGElement) => {
    const t = window.setTimeout(
      () => {
        if (seen && !still.matches) {
          el.classList.add("blink");
          window.setTimeout(() => el.classList.remove("blink"), 140);
        }
        blink(el);
      },
      2200 + Math.random() * 4200,
    );
    timers.push(t);
  };
  chars.forEach(blink);

  let raf = 0;
  let px = 0;
  let py = 0;
  const look = () => {
    raf = 0;
    for (const el of chars) {
      const face = el.querySelector(".felt-face");
      if (!face) continue;
      const r = face.getBoundingClientRect();
      const dx = px - (r.left + r.width / 2);
      const dy = py - (r.top + r.height / 2);
      const d = Math.hypot(dx, dy) || 1;
      const k = Math.min(1, d / 220);
      el.style.setProperty("--ex", `${f1((dx / d) * 5 * k)}px`);
      el.style.setProperty("--ey", `${f1((dy / d) * 3.6 * k)}px`);
    }
  };
  const move = (e: PointerEvent) => {
    if (!seen) return;
    px = e.clientX;
    py = e.clientY;
    if (!raf) raf = requestAnimationFrame(look);
  };
  const poke = (e: PointerEvent) => {
    const el = (e.target as Element).closest<SVGGElement>(".felt-char");
    if (!el) return;
    el.classList.remove("hop");
    void el.getBoundingClientRect();
    el.classList.add("hop", "happy");
    window.setTimeout(() => el.classList.remove("hop", "happy"), 1000);
  };
  window.addEventListener("pointermove", move, { passive: true });
  svg.addEventListener("pointerdown", poke);
  // The cast is hidden until the scene is first seen, then pops up (sheets.css). Only once script runs, so the cast
  // is never hidden from a page without it.
  svg.classList.add("armed");
  const view = new IntersectionObserver(
    ([e]) => {
      seen = e.isIntersecting;
      svg.classList.toggle("on", seen);
      if (seen) svg.classList.add("in");
    },
    { threshold: 0.35 },
  );
  view.observe(svg);
  return () => {
    timers.forEach((t) => window.clearTimeout(t));
    cancelAnimationFrame(raf);
    window.removeEventListener("pointermove", move);
    svg.removeEventListener("pointerdown", poke);
    view.disconnect();
  };
}, []);
}

/**
 * One of the cast on its own, without a setting: standing on the bottom edge of its box, with room above to hop. It
 * lives like the cast of a scene. Decoration only, hidden from screen readers.
 */
export function FeltBuddy({ name, cast, className }: { name: string; cast: CastName; className?: string }) {
  const ref = useRef<SVGSVGElement>(null);
  const id: Ids = (s) => `felt-${name}-${s}`;
  useFeltLife(ref);
  const half = cast === "vox" ? 120 : 90;
  const top = TALL[cast] + 48;
  return (
    <svg ref={ref} className={`felt${className ? ` ${className}` : ""}`} viewBox={`${-half} ${-top} ${half * 2} ${top + 12}`} aria-hidden="true">
      <FeltDefs id={id} />
      <ellipse cx="0" cy="-2" rx={half * 0.62} ry="8" fill="#000" opacity="0.28" filter={`url(#${id("blur")})`} />
      <g className={`felt-char felt-${cast}`}>
        <g className="felt-hop">
          <g className="felt-bob">
            <Character id={id} name={cast} />
          </g>
        </g>
      </g>
    </svg>
  );
}
