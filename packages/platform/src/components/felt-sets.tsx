import type { CSSProperties, ReactNode } from "react";
import { C, f1, Felt, Flower, GREENS, Leaf, PETALS, W, circle, roundRect, seeded, type CastName, type Ids } from "./felt-kit";
import { jungleDress } from "./felt-jungle";

/*
 * The places the felt cast stands. Each setting draws what is behind the cast and in front of it, and says where each
 * member of the cast stands; FeltScene (felt.tsx) puts the cast there and brings them to life.
 *
 *   branch   a long felt branch with leaves and flowers
 *   clouds   a cloud each, with a stitched message trail across the sky and a paper plane at its end (agents)
 *   shelves  three shelves stepping down, one per layer, with stitched arrows running down them (layers)
 *   gate     a picket fence with a gate that opens when its keeper is hovered or clicked (approvals)
 *   hill     a sunny hill in front of a darker one (getting started)
 *   jungle   the branch, deep in a jungle: big leaves swaying behind it, flowers in front, butterflies over it
 */

export type SetName = "branch" | "clouds" | "shelves" | "gate" | "hill" | "jungle";
/** Where one of the cast stands. `s` overrides the usual size; `keeper` marks the one who opens the gate. */
export type Stand = { x: number; y: number; s?: number; keeper?: boolean };
/** `sky` is the highest point of the setting's own decoration that should always show (a sun, sparkles). */
export type Built = { h: number; back: ReactNode; stands: Stand[]; front?: ReactNode; sky?: number };
type Ctx = { id: Ids; cast: CastName[]; rand: () => number; labels?: string[] };

/** Where each of a cast of n stands along a line. */
function spots(n: number) {
  const gap = Math.min(210, 1000 / n);
  return Array.from({ length: n }, (_, i) => W / 2 + (i - (n - 1) / 2) * gap);
}

/** The ground under a curve: the curve across the whole width, closed along the bottom. */
function ground(f: (x: number) => number, bottom: number) {
  const pts: string[] = [];
  for (let x = -40; x <= W + 40; x += 20) pts.push(`${x},${f1(f(x))}`);
  return `M${pts.join(" L")} L${W + 40},${bottom} L-40,${bottom}Z`;
}

/**
 * Blades of grass and flowers along a curve, behind the cast or in front of it. It has its own seed: a component can be
 * rendered more than once, so it must not draw from a sequence it shares with others.
 */
function Meadow({
  id,
  f,
  seed,
  blades,
  flowers = 0,
  dy = 2,
}: {
  id: Ids;
  f: (x: number) => number;
  seed: number;
  blades: number;
  flowers?: number;
  dy?: number;
}) {
  const rand = seeded(seed);
  const g = Array.from({ length: blades }, (_, i) => {
    const x = (i + rand()) * (W / blades);
    return { x, y: f(x) + dy + rand() * 3, a: -140 + rand() * 100, s: 0.6 + rand() * 0.5, c: GREENS[i % GREENS.length] };
  });
  const fl = Array.from({ length: flowers }, (_, i) => {
    const x = (i + 0.5 + (rand() - 0.5) * 0.6) * (W / flowers);
    return { x, y: f(x) + dy + 2, s: 0.8 + rand() * 0.5, c: PETALS[i % PETALS.length] };
  });
  return (
    <>
      {g.map((l, i) => (
        <Leaf key={i} id={id} {...l} />
      ))}
      {fl.map((l, i) => (
        <Flower key={i} id={id} {...l} />
      ))}
    </>
  );
}

const CLOUD = "#f2f0eb";

/** A cloud whose top, at (0, 0), is soft enough to stand in. */
function Cloud({ id, x, y, s = 1, className, style }: { id: Ids; x: number; y: number; s?: number; className?: string; style?: CSSProperties }) {
  // Circles only, all drawn the same way round, so where they overlap they add up instead of cutting holes.
  const d = [
    [-62, 46, 32],
    [-26, 30, 34],
    [0, 40, 44],
    [40, 30, 30],
    [64, 48, 34],
    [-74, 62, 22],
    [-40, 62, 26],
    [0, 62, 28],
    [40, 62, 26],
    [76, 62, 22],
  ]
    .map(([x, y, r]) => circle(x, y, r))
    .join(" ");
  return (
    <g className={className} style={style} transform={`translate(${f1(x)} ${f1(y)}) scale(${s})`}>
      <ellipse cx="0" cy="96" rx="80" ry="8" fill="#000" opacity="0.16" filter={`url(#${id("blur")})`} />
      <Felt id={id} d={d} fill={CLOUD} />
    </g>
  );
}

/** A four-pointed sparkle. */
const spark = (x: number, y: number, r: number) =>
  `M${f1(x)},${f1(y - r)} Q${f1(x)},${f1(y)} ${f1(x + r)},${f1(y)} Q${f1(x)},${f1(y)} ${f1(x)},${f1(y + r)} Q${f1(x)},${f1(y)} ${f1(x - r)},${f1(y)} Q${f1(x)},${f1(y)} ${f1(x)},${f1(y - r)}Z`;

/** The top edge of the branch's log. */
const logTop = (x: number) => 270 + 7 * Math.sin(x / 150 + 0.6) - 4 * Math.sin(x / 61);

function branch({ id, cast, rand }: Ctx): Built {
  const top = logTop;
  const leaves = Array.from({ length: 30 }, (_, i) => {
    const x = (i + rand()) * (W / 30);
    return { x, y: top(x) + 2 + rand() * 4, a: -160 + rand() * 140, s: 0.7 + rand() * 0.6, c: GREENS[i % GREENS.length] };
  });
  const front = Array.from({ length: 9 }, (_, i) => {
    const x = (i + 0.2 + rand() * 0.6) * (W / 9);
    return { x, y: top(x) + 14, a: -100 + rand() * 60 - (i % 2) * 120, s: 0.8 + rand() * 0.4, c: GREENS[(i + 1) % GREENS.length] };
  });
  const flowers = Array.from({ length: 9 }, (_, i) => {
    const x = (i + 0.5 + (rand() - 0.5) * 0.6) * (W / 9);
    return { x, y: top(x) + 2, s: 0.9 + rand() * 0.5, c: PETALS[i % PETALS.length] };
  });
  // A long felt log, a little wavy, running off both edges.
  const pts: string[] = [];
  for (let x = -40; x <= W + 40; x += 20) pts.push(`${x},${f1(top(x))}`);
  for (let x = W + 40; x >= -40; x -= 20) pts.push(`${x},${f1(top(x) + 46 + 3 * Math.sin(x / 90))}`);
  const grain = Array.from({ length: 5 }, (_, k) => {
    const segs: string[] = [];
    for (let x = -40; x <= W + 40; x += 40) segs.push(`${x},${f1(top(x) + 12 + k * 7 + 2 * Math.sin(x / 47 + k))}`);
    return `M${segs.join(" L")}`;
  });
  return {
    h: 350,
    stands: spots(cast.length).map((x) => ({ x, y: top(x) + 8 })),
    back: (
      <>
        <Felt id={id} d={`M${pts.join(" L")}Z`} fill={C.bark} rib={0.12} across />
        {grain.map((d, k) => (
          <path key={k} d={d} fill="none" stroke="#000" strokeOpacity="0.16" strokeWidth="1.4" strokeDasharray={k % 2 ? "6 9" : "14 7"} strokeLinecap="round" />
        ))}
        {leaves.map((l, i) => (
          <Leaf key={i} id={id} {...l} />
        ))}
        {flowers.map((fl, i) => (
          <Flower key={i} id={id} {...fl} />
        ))}
      </>
    ),
    front: front.map((l, i) => <Leaf key={i} id={id} {...l} />),
  };
}

function clouds({ id, cast, rand }: Ctx): Built {
  const lift = [0, 58, 22, 72, 12, 46];
  // Each stands a little sunk into its cloud.
  const stands = spots(cast.length).map((x, i) => ({ x, y: 272 - lift[i % lift.length] }));
  const sparks = Array.from({ length: 8 }, (_, i) => ({ x: (i + 0.2 + rand() * 0.6) * (W / 8), y: 24 + rand() * 90, r: 7 + rand() * 6 }));
  return {
    h: 380,
    sky: 8,
    stands,
    back: (
      <>
        <Cloud id={id} x={110} y={150} s={0.45} className="felt-drift" />
        <Cloud id={id} x={1100} y={176} s={0.5} className="felt-drift" style={{ animationDelay: "-6s" }} />
        <path
          className="felt-flow"
          d="M-30,170 C180,40 380,200 600,96 S960,30 1130,96"
          fill="none"
          stroke={C.orange}
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeDasharray="1 9"
        />
        <g transform="translate(1150 104) rotate(22)">
          <Felt id={id} d="M0,0 L-44,-16 L-30,2 Z" fill="#ffffff" />
          <Felt id={id} d="M0,0 L-30,2 L-36,16 Z" fill="#dcd8cf" />
        </g>
        {sparks.map((p, i) => (
          <path key={i} className="felt-spark" style={{ animationDelay: `${-i * 0.9}s` }} d={spark(p.x, p.y, p.r)} fill={C.butter} />
        ))}
        {stands.map((st, i) => (
          <Cloud key={i} id={id} x={st.x} y={st.y - 10} s={cast[i] === "vox" ? 1.12 : 0.9} />
        ))}
      </>
    ),
  };
}

function shelves({ id, cast, labels = ["ui", "services", "data"] }: Ctx): Built {
  const w = 330;
  const planks = [0, 1, 2].map((k) => ({ x: 70 + k * 370, y: 175 + k * 95 }));
  const per = planks.map(() => [] as number[]);
  cast.forEach((_, i) => per[cast.length <= 3 ? i : Math.floor((i * 3) / cast.length)].push(i));
  const stands: Stand[] = [];
  per.forEach((members, k) =>
    members.forEach((i, j) => {
      stands[i] = { x: planks[k].x + (w * (j + 1)) / (members.length + 1), y: planks[k].y + 2, s: members.length > 1 ? 0.74 : 0.9 };
    }),
  );
  const pot = (x: number, y: number, k: number) => (
    <g key={`pot${k}`} transform={`translate(${x} ${y})`}>
      {[-120, -88, -58].map((a, i) => (
        <Leaf key={a} id={id} x={0} y={-26} a={a} s={0.75} c={GREENS[(i + k) % GREENS.length]} />
      ))}
      <Felt id={id} d="M-17,-30 L17,-30 L13,0 L-13,0Z" fill={C.coral} seam="M-12,-24 L12,-24" />
    </g>
  );
  return {
    h: 440,
    stands,
    back: (
      <>
        {planks.slice(0, 2).map((p, k) => {
          const a = { x: p.x + w + 6, y: p.y + 14 };
          const b = { x: planks[k + 1].x + 34, y: planks[k + 1].y - 16 };
          return (
            <g key={k} fill="none" stroke={C.orange} strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
              <path className="felt-flow" d={`M${a.x},${a.y} C${a.x + 40},${a.y} ${b.x},${a.y + 10} ${b.x},${b.y}`} strokeDasharray="1 9" />
              <path d={`M${b.x - 7},${b.y - 9} L${b.x},${b.y} L${b.x + 7},${b.y - 9}`} />
            </g>
          );
        })}
        {planks.map((p, k) => (
          <g key={k}>
            {[44, w - 60].map((dx) => (
              <Felt key={dx} id={id} d={roundRect(p.x + dx, p.y + 20, 16, 42, 5)} fill="#5e3f2a" />
            ))}
            <Felt id={id} d={roundRect(p.x, p.y, w, 28, 11)} seam={roundRect(p.x + 8, p.y + 6, w - 16, 16, 6)} fill={C.bark} rib={0.14} across />
            {labels[k] && (
              <text
                x={p.x + w - 22}
                y={p.y + 19}
                textAnchor="end"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                fontSize="15"
                letterSpacing="1.5"
                fill="#f3e7d3"
                opacity="0.92"
              >
                {labels[k]}
              </text>
            )}
          </g>
        ))}
        {pot(planks[0].x + 34, planks[0].y + 2, 0)}
        {pot(planks[2].x + w - 34, planks[2].y + 2, 1)}
      </>
    ),
  };
}

function gate({ id, cast }: Ctx): Built {
  const g = (x: number) => 292 + 6 * Math.sin(x / 170 + 1) - 3 * Math.sin(x / 53);
  const [l, r] = [460, 580];
  const picket = (x: number, top: number, hw: number) => `M${x - hw},${f1(g(x) + 6)} V${top + 18} L${x},${top} L${x + hw},${top + 18} V${f1(g(x) + 6)}Z`;
  const fence: string[] = [];
  for (let x = 8; x < W + 30; x += 50) if (x < l - 24 || x > r + 24) fence.push(picket(x, 170, 13));
  const rails = [206, 252].map((y) => `${roundRect(-40, y, l - 20 + 40, 14, 6)} ${roundRect(r + 20, y, W + 40 - r - 20, 14, 6)}`).join(" ");
  const door = [l + 18, l + 46, l + 74, l + 102].map((x) => `M${x - 10},270 V196 L${x},182 L${x + 10},196 V270Z`).join(" ");
  const xs = [350, 690, 870, 1050, 190, 1170];
  const stands = cast.map((_, i) => ({ x: xs[i % xs.length], y: g(xs[i % xs.length]) + 6, keeper: i === 1 }));
  return {
    h: 350,
    stands,
    back: (
      <>
        <Felt id={id} d={rails} fill={C.oat} rib={0.2} across />
        <Felt id={id} d={fence.join(" ")} fill={C.oat} />
        <g className="felt-gate-door">
          <Felt id={id} d={`${roundRect(l + 6, 206, r - l - 12, 12, 5)} ${roundRect(l + 6, 248, r - l - 12, 12, 5)}`} fill="#d9cdb4" />
          <Felt id={id} d={door} fill={C.oat} />
          <path d={`M${l + 14},256 L${r - 14},212`} stroke="#000" strokeOpacity="0.3" strokeWidth="1.8" strokeDasharray="3.2 4.4" strokeLinecap="round" />
        </g>
        {[l, r].map((x) => (
          <g key={x}>
            <Felt id={id} d={roundRect(x - 10, 150, 20, g(x) + 8 - 150, 6)} fill={C.navy} rib={0.4} />
            <Felt id={id} d={circle(x, 144, 12)} fill={C.orange} />
          </g>
        ))}
        <Felt id={id} d={ground(g, 370)} fill={GREENS[0]} rib={0.16} across />
        <Meadow id={id} f={g} seed={38} blades={34} flowers={10} />
      </>
    ),
    front: <Meadow id={id} f={(x) => g(x) + 14} seed={69} blades={10} />,
  };
}

function hill({ id, cast }: Ctx): Built {
  const back = (x: number) => 300 - 70 * Math.exp(-(((x - 200) / 260) ** 2)) - 50 * Math.exp(-(((x - 1000) / 280) ** 2));
  const front = (x: number) => 336 - 84 * Math.exp(-(((x - 620) / 420) ** 2));
  const rays = Array.from({ length: 12 }, (_, i) => {
    const a = (i * Math.PI) / 6;
    return `M${f1(Math.cos(a) * 58)},${f1(Math.sin(a) * 58)} L${f1(Math.cos(a) * 72)},${f1(Math.sin(a) * 72)}`;
  }).join(" ");
  return {
    h: 380,
    sky: 8,
    stands: spots(cast.length).map((x) => ({ x, y: front(x) + 6 })),
    back: (
      <>
        <g transform="translate(1112 84)">
          <path className="felt-sun-rays" d={rays} stroke="#f2a93b" strokeWidth="6" strokeLinecap="round" />
          <Felt id={id} d={circle(0, 0, 44)} fill={C.butter} rib={0.2} seam={circle(0, 0, 36)} />
          <path d="M-20,-2 Q-13,-10 -6,-2 M6,-2 Q13,-10 20,-2 M-10,12 Q0,20 10,12" fill="none" stroke={C.ink} strokeWidth="3" strokeLinecap="round" />
        </g>
        <Cloud id={id} x={240} y={52} s={0.5} className="felt-drift" />
        <Cloud id={id} x={760} y={40} s={0.36} className="felt-drift" style={{ animationDelay: "-7s" }} />
        <Felt id={id} d={ground(back, 400)} fill={GREENS[2]} rib={0.14} across />
        <Meadow id={id} f={back} seed={100} blades={16} dy={4} />
        <Felt id={id} d={ground(front, 400)} fill={GREENS[1]} rib={0.16} across />
        <Meadow id={id} f={front} seed={131} blades={30} flowers={12} />
      </>
    ),
    front: <Meadow id={id} f={(x) => front(x) + 16} seed={162} blades={10} />,
  };
}

/** The branch, deep in the jungle (felt-jungle.tsx): leaves in three depths, flowers, and a few animals. */
function jungle(ctx: Ctx): Built {
  const base = branch(ctx);
  const dress = jungleDress({ id: ctx.id, xs: spots(ctx.cast.length), top: logTop });
  return {
    ...base,
    back: (
      <>
        {dress.back}
        {base.back}
        {dress.onLog}
      </>
    ),
    front: (
      <>
        {base.front}
        {dress.front}
      </>
    ),
  };
}

export const SETS: Record<SetName, (ctx: Ctx) => Built> = { branch, clouds, shelves, gate, hill, jungle };
