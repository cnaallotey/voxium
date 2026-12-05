"use client";

import { useRef, type ReactNode, type RefObject } from "react";
import { useMotion } from "@/lib/motion";
import { Character, f1, FeltDefs, seeded, W, type CastName, type Ids } from "./felt-kit";
import { feltMotion } from "./felt-motion";
import { SETS, type SetName } from "./felt-sets";
import { STORIES, type StoryName } from "./felt-stories";

export type { CastName } from "./felt-kit";
export type { SetName } from "./felt-sets";
export type { StoryName } from "./felt-stories";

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
  story,
  className,
  children,
}: {
  name: string;
  cast: CastName[];
  set?: SetName;
  labels?: string[];
  /** A story the cast acts out (felt-stories.tsx); FeltStory picks its setting and cast to match. */
  story?: StoryName;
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
  const reach = Math.min(sky, story ? STORIES[story].sky : sky, ...cast.map((c, i) => stands[i].y - TALL[c] * (stands[i].s ?? 0.92) * (c === "vox" ? 0.89 : 1) - 40));
  const k = (h - Math.max(0, reach)) / W;

  useFeltLife(ref, story);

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
              <g className={`felt-char felt-${c}`}>
                <g className="felt-hop">
                  <g className="felt-bob">
                    <Character id={id} name={c} />
                  </g>
                </g>
              </g>
            </g>
          );
        })}
        {story && STORIES[story].props({ id, stands })}
        {front}
      </svg>
    </div>
  );
}

/**
 * A felt scene whose cast acts out a story on a loop while it is on screen (felt-stories.tsx): an import bounced off a
 * rule, an agent asking at the gate before it writes, a proposal only a person can approve.
 */
export function FeltStory({ name, story, className }: { name: string; story: StoryName; className?: string }) {
  const { set, cast, labels } = STORIES[story];
  return <FeltScene name={name} set={set} cast={cast} labels={labels} story={story} className={`felt-story${className ? ` ${className}` : ""}`} />;
}

/** Brings a felt SVG to life with anime.js (felt-motion.ts), with its story if it has one; with reduced motion it holds still. */
function useFeltLife(ref: RefObject<SVGSVGElement | null>, story?: StoryName) {
  useMotion(ref, (_scope, root) => {
    const svg = root as SVGSVGElement;
    return feltMotion(svg, story ? [STORIES[story].play(svg)] : []);
  });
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
