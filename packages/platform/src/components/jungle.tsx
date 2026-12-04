"use client";

import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { seeded } from "./felt-kit";
import {
  banana,
  bromeliad,
  calathea,
  DRAGONFLY,
  DROP,
  fern,
  FROG,
  heliconia,
  monstera,
  orchid,
  palm,
  PARROT,
  philodendron,
  vine,
  WING,
  type Plant,
} from "./jungle-shapes";

/*
 * The jungle of the home page, in CSS 3D (jungle.css). Each leaf is a flat plant from jungle-shapes.ts standing at its
 * own depth; leaves sway from their stems and bend towards and away from the reader, and the whole clump turns or
 * unfolds as the page scrolls, so near leaves slide over far ones.
 *
 *   JungleHead    big leaves growing in from both edges of the sheet beside a centred heading, in two depths, with
 *                 flowers, a parrot on a branch or a frog at the foot; on wide screens only, where that room is empty
 *   JungleCanopy  leaves hanging from the top edge of a sheet in two rows, hanging heliconias, vines (some
 *                 in flower) that swing, dew that drips, and now and then a butterfly or a dragonfly, all inside the
 *                 section's top padding, so they never reach the text
 *
 * The plants are drawn once (JungleDefs) and reused. Everything moves only while on screen and holds still for people
 * who ask for less motion. Decoration only, hidden from screen readers.
 */

type Kind = "monstera" | "palm" | "banana" | "fern" | "philo" | "cala" | "heli" | "brom" | "orchid";

const PLANTS: Record<"monstera" | "palm" | "banana" | "fern" | "philo" | "cala", Plant> = {
  monstera: monstera(),
  palm: palm(),
  banana: banana(),
  fern: fern(),
  philo: philodendron(),
  cala: calathea(),
};
const HELI = heliconia();
const BROM = bromeliad();
const ORCHID = orchid();
const VINE = vine(190);
const BLOOM = vine(190, true);

/** Flat jungle greens, deep to light, and the darker greens of the far row. */
export const JG = { deep: "#2f6b45", leaf: "#3d8a55", moss: "#5c9a4f", teal: "#2e6e64", lime: "#7fb35a", sprout: "#a3c46b" };
const MIX = [JG.deep, JG.leaf, JG.teal, JG.moss, JG.lime];
const FAR = ["#244f3c", "#1f4a44", "#2a5a45", "#29523f"];
const WINGS = ["#ff6a2b", "#86b6e0", "#f2c14e"];
const PINK = "#f28fae";
const INK = "#1a0d06";

const vars = (v: Record<string, string | number>) => v as CSSProperties;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** The plants, drawn once on the page for every leaf to reuse. */
export function JungleDefs() {
  return (
    <svg className="jg-defs" width="0" height="0" aria-hidden="true" focusable="false">
      <defs>
        {Object.entries(PLANTS).map(([k, p]) => (
          <g key={k} id={`jg-${k}`}>
            {p.stem && <path d={p.stem} fill="currentColor" />}
            <path d={p.blade} fill="currentColor" fillRule="evenodd" />
            {p.shade && <path d={p.shade} fill="#fff" opacity="0.13" fillRule="evenodd" />}
            {p.stripe && <path d={p.stripe} fill="none" stroke="#fff" strokeOpacity="0.4" strokeWidth="3" strokeLinecap="round" />}
            {k === "palm" || k === "fern" ? (
              <path d={p.vein} fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
            ) : (
              <path d={p.vein} fill="none" stroke="#000" strokeOpacity="0.2" strokeWidth="1.5" strokeDasharray="3 3.6" strokeLinecap="round" />
            )}
          </g>
        ))}
        <g id="jg-heli">
          <path d={HELI.vein} fill="none" stroke={JG.moss} strokeWidth="5" strokeLinecap="round" />
          <path d={HELI.blade} fill="currentColor" />
          <path d={HELI.extra} fill="#ff6a2b" />
          <path d={HELI.tips} fill="#f2c14e" />
        </g>
        <g id="jg-brom">
          <path d={BROM.blade} fill="currentColor" />
          <path d={BROM.shade} fill="#fff" opacity="0.14" />
          <path d={BROM.extra} fill="#e06a5a" />
        </g>
        <g id="jg-orchid">
          <path d={ORCHID.stem} fill="none" stroke={JG.moss} strokeWidth="2.4" strokeLinecap="round" />
          <path d={ORCHID.petals} fill={PINK} />
          <path d={ORCHID.lips} fill="#c2407a" />
          <path d={ORCHID.buds} fill={PINK} opacity="0.8" />
        </g>
        <g id="jg-vine">
          <path d={VINE.vein} fill="none" stroke={JG.deep} strokeWidth="2.4" strokeLinecap="round" />
          <path d={VINE.blade} fill="currentColor" />
          <path d={VINE.shade} fill="#fff" opacity="0.14" />
        </g>
        <g id="jg-bloom">
          <path d={BLOOM.vein} fill="none" stroke={JG.deep} strokeWidth="2.4" strokeLinecap="round" />
          <path d={BLOOM.blade} fill="currentColor" />
          <path d={BLOOM.shade} fill="#fff" opacity="0.14" />
          <path d={BLOOM.flowers} fill="#ff8fa3" />
          <path d={BLOOM.hearts} fill="#f2c14e" />
        </g>
        <g id="jg-wing">
          <path d={WING.upper} fill="currentColor" />
          <path d={WING.lower} fill="currentColor" opacity="0.8" />
          <path d={WING.spot} fill={INK} opacity="0.7" />
          <path d={WING.edge} fill="none" stroke={INK} strokeOpacity="0.3" strokeWidth="1.2" />
        </g>
        <path id="jg-drop" d={DROP} fill="#86b6e0" />
      </defs>
    </svg>
  );
}

/**
 * A leaf: its stem at (x%, y%) of the clump, turned `a` degrees from upright (clockwise), `s` units long, `z` px towards
 * the reader. A unit is the clump's width beside a heading and its height in a canopy.
 */
type Leaf = { k: Kind; x: number; y: number; a: number; s: number; z: number; c: string };

/** How far a plant spreads either side of its stem, as a share of its box. */
const SPREAD: Partial<Record<Kind, number>> = { orchid: 0.62, brom: 0.52 };

/**
 * How far a leaf reaches across (to the right) and down from its stem, in units: the plants fill about 0.45 of their
 * box either side of the stem and 0.97 of it upward.
 */
const reach = (k: Kind, a: number, s: number) => {
  const w = SPREAD[k] ?? 0.45;
  const sin = Math.sin((a * Math.PI) / 180);
  const cos = Math.cos((a * Math.PI) / 180);
  return { right: s * (w * Math.abs(cos) + 0.97 * Math.max(0, sin)), down: s * (w * Math.abs(sin) + 0.97 * Math.max(0, -cos)) };
};

function LeafEl({ l, i }: { l: Leaf; i: number }) {
  return (
    <span
      className="jg-leaf"
      style={vars({
        "--x": `${r2(l.x)}%`,
        "--y": `${r2(l.y)}%`,
        "--a": `${r2(l.a)}deg`,
        "--s": r2(l.s),
        "--z": `${Math.round(l.z)}px`,
        "--d": `${(4.4 + (i % 4) * 0.9).toFixed(1)}s`,
        "--dl": `${(-i * 1.3).toFixed(1)}s`,
        "--g0": `${(i * 7) % 28}%`,
        color: l.c,
      })}
    >
      <svg className="jg-sway" viewBox="-60 -118 120 120" overflow="visible">
        <use href={`#jg-${l.k}`} />
      </svg>
    </span>
  );
}

function Vine({ x, w, z, c, i, bloom }: { x: number; w: number; z: number; c: string; i: number; bloom?: boolean }) {
  return (
    <span
      className="jg-vine"
      style={vars({ "--x": `${r2(x)}%`, "--w": r2(w), "--z": `${z}px`, "--d": `${(5 + (i % 3)).toFixed(1)}s`, "--dl": `${(-i * 1.9).toFixed(1)}s`, color: c })}
    >
      <svg viewBox="-20 0 40 200" overflow="visible">
        <use href={bloom ? "#jg-bloom" : "#jg-vine"} />
      </svg>
    </span>
  );
}

/** A butterfly with wings that beat in 3D, flying a loop around its box (jungle.css, .jg-flight). */
function Butterfly({ c, path }: { c: string; path: "a" | "b" | "c" }) {
  return (
    <span className={`jg-flight ${path}`}>
      <span className="jg-fly" style={{ color: c }}>
        <svg className="jg-wing l" viewBox="-2 -28 40 56" overflow="visible">
          <use href="#jg-wing" />
        </svg>
        <svg className="jg-wing r" viewBox="-2 -28 40 56" overflow="visible">
          <use href="#jg-wing" />
        </svg>
      </span>
    </span>
  );
}

/** A dragonfly that darts and hovers about its box, its wings a blur. */
function Dragonfly({ path }: { path: "d" | "e" }) {
  return (
    <span className={`jg-flight ${path}`}>
      <svg className="jg-dfly" viewBox="-32 -24 64 54" overflow="visible">
        <g className="jg-buzz">
          <path d={DRAGONFLY.back} fill="#86b6e0" opacity="0.6" />
          <path d={DRAGONFLY.front} fill="#86b6e0" opacity="0.75" />
        </g>
        <path d={DRAGONFLY.body} fill={JG.teal} />
      </svg>
    </span>
  );
}

/** Dew that gathers at (x%, y%) of a canopy and drips. */
function Drop({ x, y, i }: { x: number; y: number; i: number }) {
  return (
    <span
      className="jg-drop"
      style={vars({ "--x": `${r2(x)}%`, "--y": `${r2(y)}%`, "--dl": `${(-i * 2.3).toFixed(1)}s`, "--d": `${(5.5 + (i % 3) * 1.4).toFixed(1)}s` })}
    >
      <svg viewBox="-5 -1 10 14">
        <use href="#jg-drop" />
      </svg>
    </span>
  );
}

/** A parrot on a branch that grows in from the sheet's edge; it bobs its head and flicks its tail. */
function Perch({ x, y, z }: { x: number; y: number; z: number }) {
  return (
    <span className="jg-perch" style={vars({ "--x": `${x}%`, "--y": `${y}%`, "--z": `${z}px` })}>
      <svg viewBox="-100 -70 160 120" overflow="visible">
        <path d="M-110,-5 C-60,-10 0,-8 56,-3 C62,-2 62,4 56,4 C0,6 -60,9 -110,7Z" fill="#7a5236" />
        <path d="M-40,-6 C-30,-20 -22,-26 -12,-30" fill="none" stroke="#7a5236" strokeWidth="3.4" strokeLinecap="round" />
        <path d="M-12,-30 C-4,-40 10,-38 12,-30 C4,-26 -4,-26 -12,-30Z" fill={JG.lime} />
        <path d="M40,-2 C46,-14 60,-16 64,-8 C58,-4 50,-2 40,-2Z" fill={JG.moss} />
        <path d="M-110,1 C-60,-2 0,0 52,1" fill="none" stroke="#000" strokeOpacity="0.2" strokeWidth="1.4" strokeDasharray="5 6" />
        <g transform="translate(6 -4) scale(-0.95 0.95)">
          <g className="jg-tail">
            <path d={PARROT.tail} fill={JG.teal} />
          </g>
          <path d={PARROT.body} fill="#ff6a2b" />
          <path d={PARROT.wing} fill={JG.leaf} />
          <g className="jg-phead">
            <path d={PARROT.head} fill="#ff6a2b" />
            <path d={PARROT.beak} fill="#f2c14e" />
            <path d={PARROT.cheek} fill="#fff" opacity="0.9" />
            <path d={PARROT.eye} fill={INK} />
          </g>
          <path d={PARROT.feet} fill="#3a4160" />
        </g>
      </svg>
    </span>
  );
}

/** A frog sitting at (x%, y%) of a clump; its throat puffs and it blinks. */
function Frog({ x, y, z }: { x: number; y: number; z: number }) {
  return (
    <span className="jg-frog" style={vars({ "--x": `${x}%`, "--y": `${y}%`, "--z": `${z}px` })}>
      <svg viewBox="-36 -46 72 48" overflow="visible">
        <path d={FROG.feet} fill="#4f8a3a" />
        <path d={FROG.body} fill="#6fae4a" />
        <path d={FROG.belly} fill="#c9e3a0" />
        <path className="jg-throat" d={FROG.throat} fill="#e7f2c8" />
        <path d={FROG.eyes} fill="#6fae4a" />
        <path className="jg-pupils" d={FROG.pupils} fill={INK} />
        <path d={FROG.smile} fill="none" stroke={INK} strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    </span>
  );
}

/** Adds .on while the piece is on screen, so it only moves while it can be seen. */
function useAlive() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const view = new IntersectionObserver(([e]) => el.classList.toggle("on", e.isIntersecting), { rootMargin: "80px" });
    view.observe(el);
    return () => view.disconnect();
  }, []);
  return ref;
}

/*
 * The clumps beside a heading, drawn for the left edge; the right one is the same mirrored. Stems sit at or past the
 * sheet's edge, so the leaves grow in from outside it. Lower leaves point up and inward, upper ones droop. Each preset
 * also gets a dark far row behind (farRow) and one creature: a parrot on a branch or a frog at the foot.
 */
type Preset = { leaves: Leaf[]; perch?: [number, number]; frog?: [number, number] };
const FLANKS: Record<"a" | "b" | "c", Preset> = {
  a: {
    leaves: [
      { k: "banana", x: -10, y: 84, a: 66, s: 0.95, z: -120, c: JG.teal },
      { k: "palm", x: -6, y: 100, a: 48, s: 1, z: -70, c: JG.deep },
      { k: "monstera", x: -8, y: 50, a: 112, s: 0.7, z: -30, c: JG.moss },
      { k: "cala", x: 8, y: 100, a: 52, s: 0.6, z: -10, c: JG.deep },
      { k: "monstera", x: 4, y: 100, a: 26, s: 0.72, z: 10, c: JG.leaf },
      { k: "orchid", x: 18, y: 100, a: -10, s: 0.58, z: 26, c: JG.moss },
      { k: "fern", x: 30, y: 100, a: 12, s: 0.52, z: 40, c: JG.lime },
      { k: "heli", x: 50, y: 100, a: -4, s: 0.44, z: 24, c: JG.moss },
      { k: "brom", x: 40, y: 100, a: 0, s: 0.3, z: 60, c: JG.moss },
    ],
    perch: [24, 46],
  },
  b: {
    leaves: [
      { k: "palm", x: -12, y: 62, a: 98, s: 0.95, z: -60, c: JG.deep },
      { k: "banana", x: -6, y: 100, a: 40, s: 1, z: -100, c: JG.teal },
      { k: "philo", x: 2, y: 90, a: 64, s: 0.62, z: -20, c: JG.leaf },
      { k: "monstera", x: 14, y: 100, a: 16, s: 0.68, z: 20, c: JG.leaf },
      { k: "fern", x: -4, y: 90, a: 62, s: 0.62, z: 34, c: JG.lime },
      { k: "heli", x: 36, y: 100, a: 6, s: 0.42, z: 44, c: JG.moss },
      { k: "cala", x: 48, y: 100, a: -6, s: 0.4, z: 30, c: JG.teal },
    ],
    frog: [30, 100],
  },
  c: {
    leaves: [
      { k: "monstera", x: -10, y: 74, a: 70, s: 0.9, z: -110, c: JG.deep },
      { k: "palm", x: -8, y: 42, a: 120, s: 0.86, z: -40, c: JG.teal },
      { k: "banana", x: 4, y: 100, a: 30, s: 0.9, z: -20, c: JG.moss },
      { k: "philo", x: 26, y: 100, a: 14, s: 0.5, z: 10, c: JG.deep },
      { k: "monstera", x: 22, y: 100, a: 6, s: 0.6, z: 30, c: JG.leaf },
      { k: "orchid", x: 8, y: 80, a: 20, s: 0.56, z: 40, c: JG.moss },
      { k: "fern", x: 40, y: 100, a: -14, s: 0.5, z: 46, c: JG.lime },
      { k: "brom", x: 52, y: 100, a: 0, s: 0.28, z: 56, c: JG.leaf },
    ],
    perch: [20, 30],
  },
};

/** The leaves of a preset, each made small enough that it stays out of the heading's room (12% to spare). */
function fitFlank(leaves: Leaf[]) {
  return leaves.map((l) => {
    const room = 0.88 - l.x / 100;
    const r = reach(l.k, l.a, l.s).right;
    return r > room ? { ...l, s: (l.s * room) / r } : l;
  });
}

/** A dark row of leaves far behind a clump, growing in from the edge. */
function farRow(seed: number): Leaf[] {
  const rand = seeded(seed);
  const kinds: Kind[] = ["palm", "banana", "philo", "monstera"];
  return Array.from({ length: 4 }, (_, i) => ({
    k: kinds[(i + seed) % kinds.length],
    x: -12 + rand() * 14,
    y: 40 + i * 19,
    a: 50 + rand() * 50,
    s: 0.7 + rand() * 0.3,
    z: -200 - rand() * 40,
    c: FAR[i % FAR.length],
  }));
}

function Flank({ side, preset, fly }: { side: "left" | "right"; preset: keyof typeof FLANKS; fly?: string }) {
  const ref = useAlive();
  const p = FLANKS[preset];
  const leaves = fitFlank([...farRow(preset.charCodeAt(0) + (side === "left" ? 0 : 5)), ...p.leaves]);
  return (
    <div ref={ref} className={`jg jg-flank ${side}`} aria-hidden="true">
      <div className="jg-rig">
        <Vine x={30} w={0.13} z={-50} c={JG.leaf} i={side === "left" ? 0 : 1} bloom={preset !== "b"} />
        <Vine x={56} w={0.09} z={-90} c={JG.moss} i={side === "left" ? 2 : 3} />
        {leaves.map((l, i) => (
          <LeafEl key={i} l={l} i={i + (side === "left" ? 0 : 3)} />
        ))}
        {p.perch && <Perch x={p.perch[0]} y={p.perch[1]} z={50} />}
        {p.frog && <Frog x={p.frog[0]} y={p.frog[1]} z={70} />}
        {fly && <Butterfly c={fly} path={side === "left" ? "a" : "b"} />}
      </div>
    </div>
  );
}

/**
 * A centred section heading with jungle growing in from both edges of the sheet beside it. `left` and `right` choose
 * the clumps; `fly` sends a butterfly round one side.
 */
export function JungleHead({
  left = "a",
  right = "b",
  fly,
  children,
}: {
  left?: keyof typeof FLANKS;
  right?: keyof typeof FLANKS;
  fly?: "left" | "right";
  children: ReactNode;
}) {
  return (
    <div className="jg-head">
      {children}
      <Flank side="left" preset={left} fly={fly === "left" ? WINGS[0] : undefined} />
      <Flank side="right" preset={right} fly={fly === "right" ? WINGS[1] : undefined} />
    </div>
  );
}

/**
 * Leaves hanging from the top edge of a section in two rows, with hanging flowers, vines that swing and dew that drips.
 * Everything stays inside the section's top padding (jungle.css sets the band's height from it). `seed` varies it;
 * `fly` adds a butterfly and `dart` a dragonfly; `sparse` thins it out; `narrow` shows it only where a JungleHead's
 * clumps do not (below 1200px).
 */
export function JungleCanopy({ seed, fly, dart, sparse, narrow }: { seed: number; fly?: boolean; dart?: boolean; sparse?: boolean; narrow?: boolean }) {
  const ref = useAlive();
  const rand = seeded(seed * 131 + 7);
  const kinds: Kind[] = ["monstera", "banana", "palm", "fern", "philo", "cala", "palm", "monstera"];
  const fit = (l: Leaf): Leaf => {
    // Hanging down: the tip must stay inside the band.
    const down = reach(l.k, l.a, l.s).down;
    return down > 0.94 ? { ...l, s: (l.s * 0.94) / down } : l;
  };

  // The far row: small dark leaves packed along the edge.
  const backs = sparse ? 12 : 20;
  const far: Leaf[] = Array.from({ length: backs }, (_, t) => {
    const x = ((t + 0.5 + (rand() - 0.5) * 0.7) / backs) * 100;
    return fit({
      k: kinds[Math.floor(rand() * 5)],
      x,
      y: 0,
      a: 180 + (rand() - 0.5) * 110,
      s: 0.42 + rand() * 0.25,
      z: -170 - rand() * 50,
      c: FAR[t % FAR.length],
    });
  });

  // The near row: tufts of two or three, fewer in the middle third, where a heading's eyebrow sits under the band; now
  // and then a heliconia hangs among them, its bracts pointing down.
  const tufts = sparse ? 7 : 11;
  const near: Leaf[] = [];
  const drops: Array<{ x: number; y: number }> = [];
  for (let t = 0; t < tufts; t++) {
    const x = ((t + 0.5 + (rand() - 0.5) * 0.5) / tufts) * 100;
    const mid = x > 36 && x < 64;
    const n = mid ? 1 : 2 + (rand() < 0.4 ? 1 : 0);
    for (let j = 0; j < n; j++) {
      const a = 180 + (rand() - 0.5) * 90;
      const s = (mid ? 0.7 : 0.85) + rand() * 0.45;
      near.push(
        fit({
          k: kinds[Math.floor(rand() * kinds.length)],
          x: x + (j - (n - 1) / 2) * 2.4,
          y: 0,
          a,
          s,
          z: -90 + rand() * 120,
          c: MIX[Math.floor(rand() * MIX.length)],
        }),
      );
    }
    if (!mid && rand() < 0.45) {
      near.push(fit({ k: "heli", x: x + 1.6, y: 0, a: 180 + (rand() - 0.5) * 30, s: 0.7 + rand() * 0.2, z: 30, c: JG.moss }));
    }
    if (!sparse && rand() < 0.5) drops.push({ x: x + (rand() - 0.5) * 3, y: 46 + rand() * 14 });
  }
  const vines = Array.from({ length: sparse ? 3 : 5 }, (_, i) => ({
    x: ((i + 0.3 + rand() * 0.4) / (sparse ? 3 : 5)) * 100,
    w: 0.12 + rand() * 0.07,
    bloom: (i + seed) % 2 === 0,
  }));
  return (
    <div ref={ref} className={`jg jg-canopy${narrow ? " narrow" : ""}`} aria-hidden="true">
      <div className="jg-rig">
        {far.map((l, i) => (
          <LeafEl key={`f${i}`} l={l} i={i + 2} />
        ))}
        {vines.map((v, i) => (
          <Vine key={`v${i}`} x={v.x} w={v.w} z={-40 + i * 10} c={MIX[(i + seed) % MIX.length]} i={i + seed} bloom={v.bloom} />
        ))}
        {near.map((l, i) => (
          <LeafEl key={i} l={l} i={i} />
        ))}
        {drops.map((d, i) => (
          <Drop key={`d${i}`} x={d.x} y={d.y} i={i} />
        ))}
        {fly && <Butterfly c={WINGS[seed % WINGS.length]} path="c" />}
        {dart && <Dragonfly path={seed % 2 ? "d" : "e"} />}
      </div>
    </div>
  );
}
