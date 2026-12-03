/*
 * The felt kit: the pieces every felt scene is made of. The cloth (filters, knit, shading and a running stitch), the
 * cast of five soft toys, and leaves and flowers. Scenes are put together in felt-sets.tsx and shown by FeltScene in
 * felt.tsx. Every number that ends up in a path is rounded, so the server and the browser print the same markup.
 */

export type CastName = "vox" | "bit" | "loop" | "tag" | "note";

export const C = {
  orange: "#ff6a2b",
  oat: "#e8dfcc",
  navy: "#3a4160",
  sage: "#6fa596",
  butter: "#f2c14e",
  coral: "#e06a5a",
  sky: "#86b6e0",
  skyDark: "#6f9fcc",
  bark: "#7a5236",
  ink: "#1a0d06",
};

export const f1 = (n: number) => n.toFixed(1);

/** A cushion: a box with soft, rounded ends whose top and bottom bulge out a little. */
export function pillow(cx: number, cy: number, w: number, h: number, puff: number) {
  const x0 = cx - w / 2;
  const x1 = cx + w / 2;
  const y0 = cy - h / 2;
  const y1 = cy + h / 2;
  const r = h * 0.34;
  // Each end is one curve whose handles sit level with the top and bottom, so it rounds off without a corner or a nub.
  const cap = r / 3 + puff * 0.35;
  return [
    `M${f1(x0 + r)},${f1(y0)}`,
    `C${f1(x0 + w * 0.34)},${f1(y0 - puff)} ${f1(x1 - w * 0.34)},${f1(y0 - puff)} ${f1(x1 - r)},${f1(y0)}`,
    `C${f1(x1 + cap)},${f1(y0)} ${f1(x1 + cap)},${f1(y1)} ${f1(x1 - r)},${f1(y1)}`,
    `C${f1(x1 - w * 0.34)},${f1(y1 + puff)} ${f1(x0 + w * 0.34)},${f1(y1 + puff)} ${f1(x0 + r)},${f1(y1)}`,
    `C${f1(x0 - cap)},${f1(y1)} ${f1(x0 - cap)},${f1(y0)} ${f1(x0 + r)},${f1(y0)}Z`,
  ].join(" ");
}

export function roundRect(x: number, y: number, w: number, h: number, r: number) {
  const [a, b, c, d, e, g, k, m] = [x, y, x + r, x + w - r, x + w, y + r, y + h - r, y + h].map(f1);
  return `M${c},${b} H${d} Q${e},${b} ${e},${g} V${k} Q${e},${m} ${d},${m} H${c} Q${a},${m} ${a},${k} V${g} Q${a},${b} ${c},${b}Z`;
}

export function circle(cx: number, cy: number, r: number) {
  // Rounded, so the server and the browser print the same numbers (their Math.sin and Math.cos can differ in the last digit).
  return `M${f1(cx - r)},${f1(cy)} a${f1(r)},${f1(r)} 0 1,0 ${f1(2 * r)},0 a${f1(r)},${f1(r)} 0 1,0 ${f1(-2 * r)},0Z`;
}

export type Ids = (s: string) => string;

/** The filters, patterns and gradients the felt is made of. */
export function FeltDefs({ id }: { id: Ids }) {
  return (
    <defs>
      <filter id={id("felt")} x="-10%" y="-12%" width="120%" height="124%" colorInterpolationFilters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency="0.07" numOctaves="2" seed="4" result="warp" />
        <feDisplacementMap in="SourceGraphic" in2="warp" scale="3" xChannelSelector="R" yChannelSelector="G" result="shape" />
        <feTurbulence type="fractalNoise" baseFrequency="0.7" numOctaves="1" seed="2" result="fuzz" />
        <feDisplacementMap in="shape" in2="fuzz" scale="2.2" xChannelSelector="R" yChannelSelector="G" result="soft" />
        <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="3" seed="9" result="fibre" />
        <feDiffuseLighting in="fibre" surfaceScale="1.8" diffuseConstant="1.05" lightingColor="#ffffff" result="grain">
          <feDistantLight azimuth="235" elevation="62" />
        </feDiffuseLighting>
        <feBlend in="soft" in2="grain" mode="multiply" result="tex" />
        <feComposite in="tex" in2="soft" operator="in" />
      </filter>
      <filter id={id("blur")} x="-20%" y="-100%" width="140%" height="300%">
        <feGaussianBlur stdDeviation="7" />
      </filter>
      <linearGradient id={id("ribg")} x1="0" x2="1" y1="0" y2="0">
        <stop offset="0" stopColor="#000" stopOpacity="0.5" />
        <stop offset="0.5" stopColor="#fff" stopOpacity="0.35" />
        <stop offset="1" stopColor="#000" stopOpacity="0.5" />
      </linearGradient>
      <pattern id={id("rib")} width="8" height="8" patternUnits="userSpaceOnUse">
        <rect width="8" height="8" fill={`url(#${id("ribg")})`} />
      </pattern>
      <pattern id={id("ribh")} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(90)">
        <rect width="8" height="8" fill={`url(#${id("ribg")})`} />
      </pattern>
      <radialGradient id={id("shade")} cx="0.36" cy="0.2" r="0.92">
        <stop offset="0" stopColor="#fff" stopOpacity="0.42" />
        <stop offset="0.42" stopColor="#fff" stopOpacity="0" />
        <stop offset="0.76" stopColor="#000" stopOpacity="0.1" />
        <stop offset="1" stopColor="#000" stopOpacity="0.5" />
      </radialGradient>
      <linearGradient id={id("under")} x1="0" x2="0" y1="0" y2="1">
        <stop offset="0.55" stopColor="#000" stopOpacity="0" />
        <stop offset="1" stopColor="#000" stopOpacity="0.28" />
      </linearGradient>
      <radialGradient id={id("bead")} cx="0.35" cy="0.3" r="0.8">
        <stop offset="0" stopColor="#4a4a4a" />
        <stop offset="0.55" stopColor="#111" />
        <stop offset="1" stopColor="#000" />
      </radialGradient>
    </defs>
  );
}

/** One piece of felt: colour, knit, light from above, shade underneath, and a running stitch inside the edge. */
export function Felt({
  id,
  d,
  fill,
  rib = 0,
  across,
  seam,
  evenOdd,
}: {
  id: Ids;
  d: string;
  fill: string;
  rib?: number;
  across?: boolean;
  seam?: string;
  evenOdd?: boolean;
}) {
  const rule = evenOdd ? "evenodd" : undefined;
  return (
    <>
      <g filter={`url(#${id("felt")})`}>
        <path d={d} fill={fill} fillRule={rule} />
        {rib > 0 && <path d={d} fill={`url(#${id(across ? "ribh" : "rib")})`} opacity={rib} fillRule={rule} />}
        <path d={d} fill={`url(#${id("shade")})`} fillRule={rule} />
        <path d={d} fill={`url(#${id("under")})`} fillRule={rule} />
      </g>
      {seam && <path d={seam} fill="none" stroke="#000" strokeOpacity="0.28" strokeWidth="1.6" strokeDasharray="3.2 4.4" strokeLinecap="round" />}
    </>
  );
}

/** Two bead eyes, and the stitched smile that shows when the character is happy. */
function Face({ id, y, dx, r = 1 }: { id: Ids; y: number; dx: number; r?: number }) {
  return (
    <g className="felt-face">
      <g className="felt-eyes">
        {[-dx, dx].map((x) => (
          <g key={x} className="felt-eye" transform={`translate(${x} ${y}) scale(${r})`}>
            <ellipse rx="7.4" ry="8.6" fill={`url(#${id("bead")})`} />
            <circle cx="-2.4" cy="-3.2" r="2.1" fill="#fff" opacity="0.9" />
            <circle cx="2.6" cy="2.8" r="0.9" fill="#fff" opacity="0.5" />
          </g>
        ))}
      </g>
      <g className="felt-smile" fill="none" stroke={C.ink} strokeWidth={3 * r} strokeLinecap="round">
        {[-dx, dx].map((x) => (
          <path key={x} d={`M${x - 7 * r},${y + 2 * r} Q${x},${y - 7 * r} ${x + 7 * r},${y + 2 * r}`} />
        ))}
      </g>
    </g>
  );
}

/** Each character in its own space: standing on (0, 0), growing upward. */
export function Character({ id, name }: { id: Ids; name: CastName }) {
  switch (name) {
    case "vox": {
      const layers = [
        { cy: -44, w: 208, h: 74, puff: 9, fill: C.navy, rib: 0.55, tilt: -1.6 },
        { cy: -112, w: 190, h: 68, puff: 8, fill: C.oat, rib: 0, tilt: 2.2 },
        { cy: -182, w: 178, h: 86, puff: 10, fill: C.orange, rib: 0.16, tilt: -2.6 },
      ];
      return (
        <>
          {layers.map((l, i) => (
            <g key={i} className={`vox-l${i}`}>
              <g transform={`rotate(${l.tilt} 0 ${l.cy})`}>
                <Felt id={id} d={pillow(0, l.cy, l.w, l.h, l.puff)} seam={pillow(0, l.cy, l.w - 18, l.h - 16, l.puff * 0.7)} fill={l.fill} rib={l.rib} />
                {i < 2 && (
                  <ellipse
                    cx="0"
                    cy={layers[i + 1].cy + layers[i + 1].h / 2 + 2}
                    rx={layers[i + 1].w * 0.4}
                    ry="7"
                    fill="#000"
                    opacity="0.3"
                    filter={`url(#${id("blur")})`}
                  />
                )}
                {i === 2 && <Face id={id} y={l.cy - 4} dx={24} />}
              </g>
            </g>
          ))}
        </>
      );
    }
    case "bit":
      return (
        <>
          <path d="M0,-108 C7,-124 -6,-138 2,-152" fill="none" stroke="#2b2622" strokeWidth="3.2" strokeLinecap="round" />
          <Felt id={id} d={circle(2, -160, 12)} fill={C.orange} />
          <Felt id={id} d={pillow(0, -56, 122, 112, 8)} seam={pillow(0, -56, 104, 96, 6)} fill={C.sage} rib={0.32} across />
          <Face id={id} y={-64} dx={20} />
        </>
      );
    case "loop":
      return (
        <>
          <Felt
            id={id}
            d={`${circle(0, -66, 64)} ${circle(0, -66, 23)}`}
            evenOdd
            fill={C.butter}
            rib={0.28}
            seam={`${circle(0, -66, 54)} ${circle(0, -66, 32)}`}
          />
          <Face id={id} y={-108} dx={15} r={0.85} />
        </>
      );
    case "tag":
      return (
        <>
          <path d="M0,-134 C10,-160 26,-170 18,-190" fill="none" stroke="#3a2a20" strokeWidth="2.6" strokeLinecap="round" />
          <Felt id={id} d={roundRect(-42, -160, 84, 160, 22)} seam={roundRect(-33, -151, 66, 142, 16)} fill={C.coral} rib={0.2} />
          <Felt id={id} d={`${circle(0, -134, 10)} ${circle(0, -134, 4.5)}`} evenOdd fill={C.oat} />
          <path
            d="M-17,-46 L-5,-33 L18,-62"
            fill="none"
            stroke="#fff"
            strokeOpacity="0.9"
            strokeWidth="3.4"
            strokeDasharray="5 3.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Face id={id} y={-96} dx={15} />
        </>
      );
    case "note":
      return (
        <>
          <Felt id={id} d={roundRect(-64, -96, 128, 96, 16)} seam={roundRect(-55, -87, 110, 78, 11)} fill={C.sky} />
          <Felt id={id} d="M-60,-92 L0,-46 L60,-92 Z" fill={C.skyDark} />
          <path d="M-52,-88 L0,-50 L52,-88" fill="none" stroke="#000" strokeOpacity="0.28" strokeWidth="1.6" strokeDasharray="3.2 4.4" strokeLinecap="round" />
          <Felt id={id} d={circle(0, -48, 9)} fill={C.orange} />
          <Face id={id} y={-24} dx={20} r={0.9} />
        </>
      );
  }
}

/** A seeded random number, so the leaves fall the same way on the server and in the browser. */
export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const W = 1200;
export const LEAF = "M0,0 C8,-11 26,-13 36,0 C26,12 8,10 0,0Z";
export const GREENS = ["#6f9d4f", "#8db55c", "#5c8a43", "#a3c46b"];
export const PETALS = ["#fff3e6", "#f6bfc9", "#ffe0b8"];

export function Leaf({ x, y, a, s, c, id }: { x: number; y: number; a: number; s: number; c: string; id: Ids }) {
  return (
    <g transform={`translate(${f1(x)} ${f1(y)}) rotate(${f1(a)}) scale(${s.toFixed(2)})`}>
      <Felt id={id} d={LEAF} fill={c} />
      <path d="M3,0 C12,-1 24,-1 32,0" fill="none" stroke="#000" strokeOpacity="0.25" strokeWidth="1.2" strokeDasharray="2.6 3" />
    </g>
  );
}

export function Flower({ x, y, s, c, id }: { x: number; y: number; s: number; c: string; id: Ids }) {
  const petals = [0, 72, 144, 216, 288].map((a) => circle(Math.cos((a * Math.PI) / 180) * 7, Math.sin((a * Math.PI) / 180) * 7, 6.4)).join(" ");
  return (
    <g transform={`translate(${f1(x)} ${f1(y)}) scale(${s.toFixed(2)})`}>
      <Felt id={id} d={petals} fill={c} />
      <Felt id={id} d={circle(0, 0, 4.6)} fill={C.butter} />
    </g>
  );
}
