import type { ReactNode } from "react";
import { C, f1, Felt, roundRect, seeded, W, type Ids } from "./felt-kit";
import {
  banana,
  blossom,
  bromeliad,
  calathea,
  DRAGONFLY,
  FALLING,
  fern,
  FROG,
  heliconia,
  monstera,
  MUSHROOMS,
  orchid,
  palm,
  PARROT,
  philodendron,
  SNAIL,
  WING,
  type Plant,
} from "./jungle-shapes";

/*
 * What turns the felt branch into a jungle (felt-sets.tsx, the "jungle" setting), in three depths:
 *
 *   far    a dark row of leaves across the whole width, flat, as if half lost in the shade
 *   mid    big felt leaves between the cast, flowers among them, an orchid arching out, moss and mushrooms on the log
 *   front  heliconias and ferns at the ends of the log, a frog in front of it, a snail on it, a parrot perched at the
 *          end, and butterflies, a dragonfly and falling leaves in the air
 *
 * The leaves sway from their stems; the animals breathe, blink, bob and crawl (jungle.css). Everything stays below the
 * top of the tallest of the cast, so the scene's crop never cuts it.
 */

const P = {
  monstera: monstera(),
  palm: palm(),
  banana: banana(),
  fern: fern(),
  philodendron: philodendron(),
  calathea: calathea(),
};
const HELI = heliconia();
const BROM = bromeliad();
const ORCHID = orchid();
const HIBISCUS = blossom(13);

/** Felt greens, deep to light, and the darker, flatter greens of the far row. */
const GREEN = ["#2f6b45", "#3d8a55", "#5c9a4f", "#2e6e64", "#7fb35a"];
const SHADE = ["#244f3c", "#1f4a44", "#2a5a45", "#29523f"];
const PINK = "#f28fae";

type Kind = keyof typeof P;

/** A plant drawn in felt (or flat, far back), stem at (x, y), swaying from its stem. */
function JPlant({ id, p, x, y, a, s, c, i, flat }: { id: Ids; p: Plant; x: number; y: number; a: number; s: number; c: string; i: number; flat?: boolean }) {
  return (
    <g transform={`translate(${f1(x)} ${f1(y)}) rotate(${f1(a)}) scale(${s.toFixed(2)})`}>
      <g className="felt-sway" style={{ animationDelay: `${f1(-i * 1.7)}s`, animationDuration: `${f1(5 + (i % 3) * 1.1)}s` }}>
        {flat ? (
          <>
            {p.stem && <path d={p.stem} fill={c} />}
            <path d={p.blade} fill={c} fillRule="evenodd" />
          </>
        ) : (
          <>
            {p.stem && <Felt id={id} d={p.stem} fill={c} />}
            <Felt id={id} d={p.blade} fill={c} evenOdd />
            {p.shade && <path d={p.shade} fill="#fff" opacity="0.13" fillRule="evenodd" />}
            {p.stripe && <path d={p.stripe} fill="none" stroke="#fff" strokeOpacity="0.4" strokeWidth="3" strokeLinecap="round" />}
            {p.vein && <path d={p.vein} fill="none" stroke="#000" strokeOpacity="0.22" strokeWidth="1.5" strokeDasharray="3 3.6" strokeLinecap="round" />}
          </>
        )}
      </g>
    </g>
  );
}

function Heliconia({ id, x, y, a, s, i }: { id: Ids; x: number; y: number; a: number; s: number; i: number }) {
  return (
    <g transform={`translate(${f1(x)} ${f1(y)}) rotate(${f1(a)}) scale(${s.toFixed(2)})`}>
      <g className="felt-sway" style={{ animationDelay: `${f1(-i * 1.3)}s` }}>
        <Felt id={id} d={roundRect(-2.6, -104, 5.2, 104, 2.6)} fill={GREEN[2]} />
        <Felt id={id} d={HELI.blade} fill={GREEN[1]} />
        <Felt id={id} d={HELI.extra ?? ""} fill={C.orange} />
        <path d={HELI.tips} fill={C.butter} />
      </g>
    </g>
  );
}

function Bromeliad({ id, x, y, s }: { id: Ids; x: number; y: number; s: number }) {
  return (
    <g transform={`translate(${f1(x)} ${f1(y)}) scale(${s.toFixed(2)})`}>
      <Felt id={id} d={BROM.blade} fill={GREEN[2]} />
      <path d={BROM.shade} fill="#fff" opacity="0.14" />
      <Felt id={id} d={BROM.extra ?? ""} fill={C.coral} />
    </g>
  );
}

function Hibiscus({ id, x, y, s, c, i }: { id: Ids; x: number; y: number; s: number; c: string; i: number }) {
  return (
    <g transform={`translate(${f1(x)} ${f1(y)}) scale(${s.toFixed(2)})`}>
      <g className="felt-nod" style={{ animationDelay: `${f1(-i * 1.1)}s` }}>
        <Felt id={id} d={HIBISCUS.petals} fill={c} />
        <path d={HIBISCUS.heart} fill={C.butter} />
        <path d="M0,0 L5,-9 M0,0 L-3,-10 M0,0 L1,-11" stroke={C.butter} strokeWidth="1.4" strokeLinecap="round" />
      </g>
    </g>
  );
}

function Orchid({ x, y, s, flip }: { x: number; y: number; s: number; flip?: boolean }) {
  return (
    <g transform={`translate(${f1(x)} ${f1(y)}) scale(${flip ? -s : s} ${s})`}>
      <g className="felt-sway" style={{ animationDuration: "7s" }}>
        <path d={ORCHID.stem} fill="none" stroke={GREEN[2]} strokeWidth="2.4" strokeLinecap="round" />
        <path d={ORCHID.petals} fill={PINK} />
        <path d={ORCHID.lips} fill="#c2407a" />
        <path d={ORCHID.buds} fill={PINK} opacity="0.8" />
      </g>
    </g>
  );
}

/** A butterfly, its wings beating and its path drifting. */
function Butterfly({ x, y, s, c, i }: { x: number; y: number; s: number; c: string; i: number }) {
  const wing = (
    <>
      <path d={WING.upper} fill={c} />
      <path d={WING.lower} fill={c} opacity="0.85" />
      <path d={WING.spot} fill={C.butter} />
      <path d={WING.edge} fill="none" stroke="#000" strokeOpacity="0.25" strokeWidth="1.2" />
    </>
  );
  return (
    <g transform={`translate(${f1(x)} ${f1(y)}) scale(${s.toFixed(2)})`}>
      <g className="felt-flutter" style={{ animationDelay: `${f1(-i * 4.5)}s` }}>
        <g className="felt-wing">{wing}</g>
        <g className="felt-wing l">
          <g transform="scale(-1 1)">{wing}</g>
        </g>
        <ellipse cx="0" cy="2" rx="2.6" ry="11" fill={C.ink} />
        <path d="M-1,-8 Q-5,-18 -8,-20 M1,-8 Q5,-18 8,-20" fill="none" stroke={C.ink} strokeWidth="1.2" strokeLinecap="round" />
      </g>
    </g>
  );
}

function Dragonfly({ x, y, s }: { x: number; y: number; s: number }) {
  return (
    <g transform={`translate(${f1(x)} ${f1(y)}) rotate(-70) scale(${s.toFixed(2)})`}>
      <g className="felt-dart">
        <g className="felt-buzz">
          <path d={DRAGONFLY.back} fill={C.sky} opacity="0.6" />
          <path d={DRAGONFLY.front} fill={C.sky} opacity="0.75" />
        </g>
        <path d={DRAGONFLY.body} fill={GREEN[3]} />
      </g>
    </g>
  );
}

function Frog({ id, x, y, s }: { id: Ids; x: number; y: number; s: number }) {
  return (
    <g transform={`translate(${f1(x)} ${f1(y)}) scale(${s.toFixed(2)})`} className="felt-frog">
      <Felt id={id} d={FROG.feet} fill="#4f8a3a" />
      <Felt id={id} d={FROG.body} fill="#6fae4a" />
      <path d={FROG.belly} fill="#c9e3a0" />
      <path className="felt-frog-throat" d={FROG.throat} fill="#e7f2c8" />
      <Felt id={id} d={FROG.eyes} fill="#6fae4a" />
      <path className="felt-frog-eyes" d={FROG.pupils} fill={C.ink} />
      <path d={FROG.smile} fill="none" stroke={C.ink} strokeWidth="1.8" strokeLinecap="round" />
    </g>
  );
}

function Parrot({ id, x, y, s }: { id: Ids; x: number; y: number; s: number }) {
  return (
    <g transform={`translate(${f1(x)} ${f1(y)}) scale(${s.toFixed(2)})`}>
      <g className="felt-parrot-tail">
        <Felt id={id} d={PARROT.tail} fill={GREEN[3]} />
      </g>
      <Felt id={id} d={PARROT.body} fill={C.orange} />
      <Felt id={id} d={PARROT.wing} fill={GREEN[1]} />
      <g className="felt-parrot-head">
        <Felt id={id} d={PARROT.head} fill={C.orange} />
        <path d={PARROT.beak} fill={C.butter} />
        <path d={PARROT.cheek} fill="#fff" opacity="0.9" />
        <path d={PARROT.eye} fill={C.ink} />
      </g>
      <path d={PARROT.feet} fill={C.navy} />
    </g>
  );
}

function Snail({ id, x, y, s }: { id: Ids; x: number; y: number; s: number }) {
  return (
    <g transform={`translate(${f1(x)} ${f1(y)}) scale(${s.toFixed(2)})`}>
      <g className="felt-crawl">
        <path d={SNAIL.horns} fill="none" stroke="#c8b08a" strokeWidth="2.4" strokeLinecap="round" />
        <path d={SNAIL.tips} fill="#c8b08a" />
        <Felt id={id} d={SNAIL.foot} fill="#d9c39e" />
        <Felt id={id} d={SNAIL.head} fill="#d9c39e" />
        <Felt id={id} d={SNAIL.shell} fill={C.coral} />
        <path d={SNAIL.spiral} fill="none" stroke="#7a2e22" strokeWidth="2" strokeLinecap="round" />
      </g>
    </g>
  );
}

function Mushrooms({ id, x, y, s }: { id: Ids; x: number; y: number; s: number }) {
  return (
    <g transform={`translate(${f1(x)} ${f1(y)}) scale(${s.toFixed(2)})`}>
      <Felt id={id} d={MUSHROOMS.stems} fill="#f3e7d3" />
      <Felt id={id} d={MUSHROOMS.caps} fill={C.coral} />
      <path d={MUSHROOMS.spots} fill="#fff" opacity="0.9" />
    </g>
  );
}

/** Patches of moss on the face of the log, and lichen dots. */
function Moss({ top, seed }: { top: (x: number) => number; seed: number }) {
  const rand = seeded(seed);
  const patches = Array.from({ length: 16 }, (_, i) => {
    const x = (i + 0.2 + rand() * 0.6) * (W / 16);
    const y = top(x) + 6 + rand() * 30;
    return { x, y, rx: 5 + rand() * 9, ry: 1.8 + rand() * 2, c: rand() < 0.5 ? "#5f8f3e" : "#6e9a48" };
  });
  const dots = Array.from({ length: 30 }, () => {
    const x = rand() * W;
    return { x, y: top(x) + 10 + rand() * 30, r: 1.2 + rand() * 1.6 };
  });
  return (
    <g>
      {patches.map((p, i) => (
        <g key={i} fill={p.c} opacity="0.75">
          <ellipse cx={f1(p.x)} cy={f1(p.y)} rx={f1(p.rx)} ry={f1(p.ry)} />
          <ellipse cx={f1(p.x + p.rx * 0.7)} cy={f1(p.y - p.ry * 0.6)} rx={f1(p.rx * 0.5)} ry={f1(p.ry * 0.8)} />
        </g>
      ))}
      {dots.map((d, i) => (
        <circle key={i} cx={f1(d.x)} cy={f1(d.y)} r={f1(d.r)} fill="#d8e3b4" opacity="0.7" />
      ))}
    </g>
  );
}

/**
 * The jungle around a branch whose top edge is `top`, for a cast standing at `xs`. `back` goes behind the log, `onLog`
 * on it (still behind the cast) and `front` in front of everything.
 */
export function jungleDress({ id, xs, top }: { id: Ids; xs: number[]; top: (x: number) => number }): { back: ReactNode; onLog: ReactNode; front: ReactNode } {
  const rand = seeded(xs.length * 53 + 11);
  const kinds: Kind[] = ["palm", "banana", "philodendron", "calathea", "monstera", "palm"];

  // Far: a dark row across the width, with taller palms towards the ends.
  const far = Array.from({ length: 18 }, (_, i) => {
    const x = (i + 0.5 + (rand() - 0.5) * 0.6) * (W / 18);
    const edge = Math.abs(x - W / 2) / (W / 2);
    return { p: P[kinds[i % kinds.length]], x, a: (rand() - 0.5) * 50, s: 0.85 + rand() * 0.35 + edge * 0.5, c: SHADE[i % SHADE.length] };
  });

  // Mid: big felt leaves at the ends and in the gaps between the cast.
  const gaps = xs.slice(1).map((x, i) => (x + xs[i]) / 2);
  const mid: Array<{ p: Plant; x: number; a: number; s: number }> = [
    { p: P.palm, x: 30, a: 22, s: 1.9 },
    { p: P.banana, x: 150, a: -14, s: 1.45 },
    { p: P.calathea, x: 108, a: 18, s: 1.05 },
    { p: P.palm, x: W - 30, a: -24, s: 1.85 },
    { p: P.banana, x: W - 140, a: 12, s: 1.5 },
    { p: P.philodendron, x: W - 100, a: -16, s: 1.05 },
    ...gaps.flatMap((x, i) => [
      { p: [P.banana, P.monstera, P.philodendron, P.calathea][i % 4], x, a: (i % 2 ? 1 : -1) * 10, s: 1.12 },
      { p: P.fern, x: x + (i % 2 ? -26 : 26), a: (i % 2 ? -1 : 1) * 34, s: 0.75 },
    ]),
  ];
  const flowers = gaps.map((x, i) => ({ x: x + (i % 2 ? 22 : -22), y: top(x) - 64 - (i % 3) * 14, c: [PINK, C.orange, "#ff8fa3", C.coral][i % 4] }));

  // The leaves that fall, each from its own spot, over the whole scene.
  const falls = [
    { x: 330, c: GREEN[4], d: 0 },
    { x: 690, c: C.butter, d: -4 },
    { x: 960, c: GREEN[2], d: -8.5 },
  ];

  const back = (
    <>
      {far.map((b, i) => (
        <JPlant key={`f${i}`} id={id} p={b.p} x={b.x} y={top(b.x) + 16} a={b.a} s={b.s} c={b.c} i={i + 3} flat />
      ))}
      <Orchid x={176} y={top(176) + 10} s={1.05} />
      <Orchid x={W - 190} y={top(W - 190) + 10} s={0.95} flip />
      {mid.map((b, i) => (
        <JPlant key={`m${i}`} id={id} p={b.p} x={b.x} y={top(b.x) + 20} a={b.a} s={b.s} c={GREEN[i % GREEN.length]} i={i} />
      ))}
      {flowers.map((f, i) => (
        <Hibiscus key={i} id={id} x={f.x} y={f.y} s={0.9} c={f.c} i={i} />
      ))}
    </>
  );

  const onLog = (
    <>
      <Moss top={top} seed={xs.length * 7 + 3} />
      <Mushrooms id={id} x={120} y={top(120) + 4} s={1} />
      <Mushrooms id={id} x={W - 168} y={top(W - 168) + 4} s={0.8} />
      <Bromeliad id={id} x={W - 120} y={top(W - 120) + 8} s={0.8} />
    </>
  );

  const front = (
    <>
      <Heliconia id={id} x={70} y={top(70) + 30} a={-8} s={1.05} i={0} />
      <JPlant id={id} p={P.fern} x={24} y={top(24) + 36} a={-30} s={0.9} c={GREEN[4]} i={3} />
      <Bromeliad id={id} x={140} y={top(140) + 16} s={0.62} />
      <Heliconia id={id} x={W - 66} y={top(W - 66) + 30} a={10} s={0.95} i={1} />
      <JPlant id={id} p={P.fern} x={W - 20} y={top(W - 20) + 36} a={28} s={0.85} c={GREEN[4]} i={5} />
      <Snail id={id} x={(xs[1] + xs[2]) / 2 + 40} y={top((xs[1] + xs[2]) / 2) + 42} s={0.62} />
      <Frog id={id} x={(xs[0] + xs[1]) / 2 + 4} y={top((xs[0] + xs[1]) / 2) + 8} s={0.7} />
      <Parrot id={id} x={(xs[xs.length - 1] + W) / 2 + 6} y={top(W - 100) + 6} s={0.9} />
      {falls.map((f, i) => (
        <g key={i} transform={`translate(${f.x} 70)`}>
          <path className="felt-fall" d={FALLING} fill={f.c} style={{ animationDelay: `${f.d}s` }} />
        </g>
      ))}
      <Dragonfly x={820} y={120} s={0.9} />
      <Butterfly x={W - 210} y={110} s={1} c={C.orange} i={0} />
      <Butterfly x={240} y={130} s={0.8} c={C.sky} i={1} />
    </>
  );

  return { back, onLog, front };
}
