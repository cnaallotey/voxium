import { createTimeline, spring, svg as path, type Timeline, type TimelineParams } from "animejs";
import type { ReactNode } from "react";
import { EASE, SWAY } from "@/lib/motion";
import { C, circle, f1, Felt, roundRect, type CastName, type Ids } from "./felt-kit";
import type { SetName, Stand } from "./felt-sets";

/*
 * Felt stories: a felt scene (felt.tsx) whose cast acts out what Voxium does, as an anime.js timeline that loops while
 * the scene is on screen. Each story picks a setting and a cast, adds its own props (a parcel, speech bubbles, a stop
 * sign, a stamp) and plays them:
 *
 *   blocked   on the shelves of the layers: an agent throws an import up to ui, the rule bounces it back, and the same
 *             import sent down to data goes through
 *   asks      at the garden gate: an agent asks the rule before it writes; a yes opens the gate, an upward import keeps
 *             it shut
 *   proposal  on the hill: an agent may propose a change but cannot approve it; the stamp is locked to it, and a person
 *             stamps the proposal
 *
 * Props start hidden, so with reduced motion (nothing plays) the scene is the plain setting and cast.
 */

export type StoryName = "blocked" | "asks" | "proposal";

type Props = { id: Ids; stands: Stand[] };
export type Story = {
  set: SetName;
  cast: CastName[];
  labels?: string[];
  /** The highest point the props reach, so the scene is never cropped above it. */
  sky: number;
  props: (p: Props) => ReactNode;
  play: (svg: SVGSVGElement) => Timeline;
};

const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";
const GO = "#5e9f64";
const PAPER = "#fbf6ec";

/** A speech bubble whose tail points down at (x, y). `side` moves the bubble left or right of the tail. */
function Bubble({ id, x, y, text, cls, side = 0, tone = "plain" }: { id: Ids; x: number; y: number; text: string; cls: string; side?: number; tone?: "plain" | "go" | "stop" }) {
  const w = Math.round(text.length * 8.6 + 34);
  const h = 38;
  const cx = side * (w / 2 - 22);
  const fill = tone === "go" ? "#dff0d8" : tone === "stop" ? "#f9d9d3" : PAPER;
  const ink = tone === "go" ? "#2f6b3a" : tone === "stop" ? "#a2372a" : C.ink;
  return (
    <g transform={`translate(${f1(x)} ${f1(y)})`}>
      <g className={`story-pop ${cls}`} opacity="0">
        <Felt id={id} d={`${roundRect(cx - w / 2, -h - 12, w, h, 15)} M-9,-13 L0,0 L9,-13Z`} fill={fill} />
        <text x={cx} y={-h / 2 - 6} textAnchor="middle" fontFamily={MONO} fontSize="15" fontWeight="600" fill={ink}>
          {text}
        </text>
      </g>
    </g>
  );
}

/** A path the props travel along, never drawn. */
const Track = ({ d, cls }: { d: string; cls: string }) => <path className={`story-track ${cls}`} d={d} fill="none" stroke="none" />;

/** What a story's timeline needs from its scene: the cast by name, and helpers for the moves they share. */
function stage(svg: SVGSVGElement) {
  const q = <T extends Element = SVGGElement>(s: string) => svg.querySelector<T>(s) as T;
  const char = (c: CastName) => q(`.felt-${c}`);
  const hop = (c: CastName) => q(`.felt-${c} .felt-hop`);
  /** How far one of the cast moves, in the scene's units, for `dx`: they are drawn scaled. */
  const along = (c: CastName, dx: number) => {
    const m = /scale\(([\d.]+)\)/.exec(char(c).parentElement?.getAttribute("transform") ?? "");
    return dx / (m ? Number(m[1]) : 1);
  };
  const track = (cls: string) => {
    const { translateX, translateY } = path.createMotionPath(q<SVGPathElement>(`.story-track.${cls}`));
    return { x: translateX, y: translateY };
  };
  const happy = (on: boolean, ...cast: CastName[]) => () => cast.forEach((c) => char(c).classList.toggle("happy", on));
  const tl = (params: TimelineParams = {}) => createTimeline({ loop: true, loopDelay: 1600, delay: 1400, defaults: { ease: EASE }, ...params });
  return { q, char, hop, along, track, happy, tl };
}

const POP_IN = { opacity: [0, 1], scale: [0.3, 1], ease: spring({ bounce: 0.5, duration: 600 }) };
const POP_OUT = { opacity: 0, scale: 0.6, duration: 260, ease: "inQuad" };
const JUMP = { y: [0, -26, 0], duration: 520, ease: "outQuad" };
const NO = { rotate: [0, -9, 8, -6, 4, 0], duration: 700, ease: SWAY };
const WADDLE = (ms: number) => ({ y: Array.from({ length: Math.round(ms / 160) + 1 }, (_, i) => (i % 2 ? -9 : 0)), duration: ms, ease: "linear" });

/* ── blocked: the shelves of ui, services and data ─────────────────────────────────────────────────────────────────── */

const blocked: Story = {
  set: "shelves",
  cast: ["tag", "bit", "vox"],
  labels: ["ui", "services", "data"],
  sky: 40,
  props: ({ id, stands }) => {
    const [, bit, vox] = stands;
    const hands = { x: bit.x, y: bit.y - 120 };
    return (
      <>
        <Track cls="up" d={`M${f1(hands.x)},${f1(hands.y)} Q520,10 412,104`} />
        <Track cls="back" d={`M412,104 Q470,100 540,270`} />
        <Track cls="down" d="M540,270 Q640,170 770,268 C800,280 824,292 840,330 Q852,362 884,365" />
        {/* The rule, standing at the edge of ui: it springs up when something tries to come in from below. */}
        <g transform="translate(385 177)">
          <g className="story-pop story-sign" opacity="0">
            <Felt id={id} d={roundRect(-4, -72, 8, 72, 3)} fill={C.navy} />
            <Felt id={id} d={circle(0, -96, 36)} fill={C.coral} seam={circle(0, -96, 29)} />
            <text x="0" y="-91" textAnchor="middle" fontFamily={MONO} fontSize="12.5" fontWeight="700" fill="#fff">
              LAYER01
            </text>
          </g>
        </g>
        {/* The import: a parcel thrown from services. */}
        <g className="story-parcel" opacity="0">
          <Felt id={id} d={roundRect(-18, -30, 36, 30, 6)} fill="#c99a62" seam={roundRect(-13, -25, 26, 20, 4)} />
          <path d="M0,-30 V0 M-18,-15 H18" stroke={C.orange} strokeWidth="3" />
        </g>
        {/* Down to data is allowed: a tick by the layers. */}
        <g transform={`translate(${f1(vox.x + 108)} ${f1(vox.y - 150)})`}>
          <g className="story-pop story-ok" opacity="0">
            <Felt id={id} d={circle(0, -24, 24)} fill={GO} seam={circle(0, -24, 18)} />
            <path d="M-10,-24 L-3,-16 L11,-33" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        </g>
      </>
    );
  },
  play: (svg) => {
    const s = stage(svg);
    const parcel = s.q(".story-parcel");
    const sign = s.q(".story-sign");
    const ok = s.q(".story-ok");
    return s
      .tl()
      .add(s.hop("bit"), { y: [0, 8, -24, 0], duration: 620 }, 0)
      .add(parcel, { opacity: [0, 1], duration: 200 }, 220)
      .add(parcel, { ...s.track("up"), rotate: [0, -30], duration: 820, ease: "inOutQuad" }, 220)
      .add(sign, POP_IN, 640)
      .add(s.hop("tag"), NO, 1040)
      .add(parcel, { ...s.track("back"), rotate: [-30, 0], duration: 700, ease: "inQuad" }, 1040)
      .add(parcel, { scaleY: [1, 0.8, 1], scaleX: [1, 1.15, 1], duration: 260, ease: "outQuad" }, 1740)
      .add(s.hop("bit"), NO, 1800)
      .add(sign, POP_OUT, 2700)
      .add(parcel, { ...s.track("down"), duration: 1700, ease: "inOutSine" }, 3000)
      .add(ok, POP_IN, 4700)
      .call(s.happy(true, "bit", "vox"), 4700)
      .add(s.hop("vox"), JUMP, 4750)
      .add(s.hop("bit"), JUMP, 4900)
      .add([parcel, ok], { opacity: 0, duration: 400, ease: "inQuad" }, 6300)
      .call(s.happy(false, "bit", "vox"), 6500);
  },
};

/* ── asks: the agent asks at the gate before it writes ─────────────────────────────────────────────────────────────── */

const asks: Story = {
  set: "gate",
  cast: ["bit", "tag"],
  sky: 64,
  props: ({ id, stands }) => {
    const [bit, tag] = stands;
    const there = 590;
    return (
      <>
        <Bubble id={id} x={bit.x + 52} y={128} side={1} cls="ask-1" text="may services use data?" />
        <Bubble id={id} x={tag.x + 46} y={112} side={1} cls="yes" tone="go" text="yes. go ahead" />
        <Bubble id={id} x={there - 40} y={128} side={-1} cls="ask-2" text="may data use ui?" />
        <Bubble id={id} x={tag.x + 46} y={112} side={1} cls="no" tone="stop" text="no: LAYER01" />
        <g className="story-walk" data-dx={there - bit.x} />
      </>
    );
  },
  play: (svg) => {
    const s = stage(svg);
    const bubble = (c: string) => s.q(`.story-pop.${c}`);
    const door = s.q(".felt-gate-door");
    // The walk moves the part that hops, so it never fights the pop-in of the whole character (felt-motion.ts).
    const bit = s.hop("bit");
    const dx = s.along("bit", Number(s.q(".story-walk").getAttribute("data-dx")));
    return s
      .tl()
      .add(bubble("ask-1"), POP_IN, 0)
      .add(bubble("yes"), POP_IN, 1300)
      .add(s.hop("tag"), JUMP, 1300)
      .add([bubble("ask-1"), bubble("yes")], POP_OUT, 2700)
      .add(door, { scaleX: [1, 0.2], duration: 700 }, 2800)
      .add(bit, { x: [0, dx], duration: 2000, ease: "inOutSine" }, 3200)
      .add(s.hop("bit"), WADDLE(2000), 3200)
      .add(door, { scaleX: [0.2, 1], duration: 700 }, 5300)
      .call(s.happy(true, "bit"), 5300)
      .add(s.hop("bit"), JUMP, 5350)
      .call(s.happy(false, "bit"), 6200)
      .add(bubble("ask-2"), POP_IN, 6600)
      .add(bubble("no"), POP_IN, 7900)
      .add(s.hop("tag"), NO, 7900)
      .add(s.hop("bit"), { scaleY: [1, 0.9, 1], duration: 500, ease: "outQuad" }, 8500)
      .add([bubble("ask-2"), bubble("no")], POP_OUT, 9500)
      .add(door, { scaleX: [1, 0.2], duration: 700 }, 9700)
      .add(bit, { x: [dx, 0], duration: 2000, ease: "inOutSine" }, 10100)
      .add(s.hop("bit"), WADDLE(2000), 10100)
      .add(door, { scaleX: [0.2, 1], duration: 700 }, 12200);
  },
};

/* ── proposal: only a person approves ──────────────────────────────────────────────────────────────────────────────── */

const proposal: Story = {
  set: "hill",
  cast: ["bit", "note", "vox"],
  sky: 8,
  props: ({ id, stands }) => {
    const [bit, note, vox] = stands;
    const stump = { x: 1000, y: 300 };
    const face = { x: note.x, y: note.y - 34 };
    return (
      <>
        <Bubble id={id} x={note.x} y={note.y - 102} cls="ask" text="split billing out?" />
        <Bubble id={id} x={bit.x + 34} y={bit.y - 176} side={-1} cls="self" text="approve it myself?" />
        <Bubble id={id} x={vox.x + 70} y={vox.y - 196} side={1} cls="yes" tone="go" text="looks right" />
        {/* The stamp rests on a stump; its trip to the proposal is measured from there. */}
        <Felt id={id} d={roundRect(stump.x - 30, stump.y - 26, 60, 40, 10)} fill={C.bark} seam={roundRect(stump.x - 22, stump.y - 20, 44, 10, 4)} />
        <g transform={`translate(${stump.x} ${stump.y - 26})`}>
          <g className="story-stamp" data-dx={face.x - stump.x} data-dy={face.y - (stump.y - 26)}>
            <Felt id={id} d={roundRect(-26, -22, 52, 22, 6)} fill={C.navy} rib={0.3} />
            <Felt id={id} d={roundRect(-7, -46, 14, 26, 5)} fill={C.oat} />
            <Felt id={id} d={circle(0, -54, 13)} fill={C.orange} />
          </g>
          <g transform="translate(34 -60)">
            <g className="story-pop story-lock" opacity="0">
              <path d="M-9,-20 V-28 A9,9 0 0,1 9,-28 V-20" fill="none" stroke={C.navy} strokeWidth="5" strokeLinecap="round" />
              <Felt id={id} d={roundRect(-15, -22, 30, 24, 6)} fill={C.butter} />
              <Felt id={id} d={circle(0, -11, 4)} fill={C.navy} />
            </g>
          </g>
        </g>
        {/* What the stamp leaves, across the flap. */}
        <g transform={`translate(${f1(face.x)} ${f1(note.y - 50)}) rotate(-7)`}>
          <g className="story-pop story-ink" opacity="0">
            <Felt id={id} d={roundRect(-50, -20, 100, 24, 6)} fill="#e7f3e2" />
            <text x="0" y="-3" textAnchor="middle" fontFamily={MONO} fontSize="13" fontWeight="700" letterSpacing="1" fill="#2f6b3a">
              APPROVED
            </text>
          </g>
        </g>
      </>
    );
  },
  play: (svg) => {
    const s = stage(svg);
    const bubble = (c: string) => s.q(`.story-pop.${c}`);
    const stamp = s.q(".story-stamp");
    const lock = s.q(".story-lock");
    const dx = Number(stamp.getAttribute("data-dx"));
    const dy = Number(stamp.getAttribute("data-dy"));
    return s
      .tl()
      .add(bubble("ask"), POP_IN, 0)
      .add(s.hop("note"), JUMP, 0)
      .add(bubble("self"), POP_IN, 1500)
      .add(s.hop("bit"), JUMP, 1500)
      .add(lock, POP_IN, 2600)
      .add(stamp, { rotate: [0, -8, 8, -5, 0], duration: 600, ease: SWAY }, 2700)
      .add(s.hop("bit"), NO, 3000)
      .add([bubble("self"), lock], POP_OUT, 3900)
      .add(bubble("yes"), POP_IN, 4200)
      .add(s.hop("vox"), JUMP, 4200)
      .add(stamp, { keyframes: [{ x: dx * 0.5, y: dy - 150, rotate: -14, duration: 520, ease: "outQuad" }, { x: dx, y: dy - 26, rotate: 0, duration: 380, ease: "inOutSine" }, { y: dy, duration: 140, ease: "inQuad" }] }, 5000)
      .add(s.hop("note"), { scaleY: [1, 0.84, 1.04, 1], scaleX: [1, 1.1, 0.98, 1], duration: 520, ease: "outQuad" }, 6040)
      .add(s.q(".story-ink"), { opacity: [0, 1], scale: [1.5, 1], duration: 260, ease: "outQuad" }, 6040)
      .add(stamp, { keyframes: [{ x: dx * 0.5, y: dy - 150, rotate: 10, duration: 520, ease: "outQuad" }, { x: 0, y: 0, rotate: 0, duration: 520, ease: "inOutSine" }] }, 6500)
      .call(s.happy(true, "bit", "note", "vox"), 6700)
      .add(s.hop("note"), JUMP, 6750)
      .add(s.hop("bit"), JUMP, 6900)
      .add([bubble("ask"), bubble("yes"), s.q(".story-ink")], { opacity: 0, duration: 400, ease: "inQuad" }, 8400)
      .call(s.happy(false, "bit", "note", "vox"), 8600);
  },
};

export const STORIES: Record<StoryName, Story> = { blocked, asks, proposal };
