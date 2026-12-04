/*
 * The plants and small animals of the jungle pieces (jungle.tsx) and of the felt jungle (felt-sets.tsx), as SVG path
 * data. Each plant grows from its stem at (0, 0) upward, about 112 units tall; a vine hangs down from (0, 0); a flower or
 * an animal is centred on (0, 0) unless it says otherwise. Numbers are rounded, so the server and the browser print the
 * same markup.
 */

const r1 = (n: number) => Math.round(n * 10) / 10;
const pt = (x: number, y: number) => `${r1(x)},${r1(y)}`;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** A thin leaf from `a` towards `dir` (a unit vector), `len` long and `w` wide at its widest. */
function lens(ax: number, ay: number, dx: number, dy: number, len: number, w: number) {
  const nx = -dy;
  const ny = dx;
  const tx = ax + dx * len;
  const ty = ay + dy * len;
  const mx = ax + dx * len * 0.42;
  const my = ay + dy * len * 0.42;
  return `M${pt(ax, ay)} Q${pt(mx + nx * w, my + ny * w)} ${pt(tx, ty)} Q${pt(mx - nx * w, my - ny * w)} ${pt(ax, ay)}Z`;
}

/** One half of a lens: the side its normal points to. */
function halfLens(ax: number, ay: number, dx: number, dy: number, len: number, w: number) {
  const tx = ax + dx * len;
  const ty = ay + dy * len;
  const mx = ax + dx * len * 0.42 - dy * w;
  const my = ay + dy * len * 0.42 + dx * w;
  return `M${pt(ax, ay)} Q${pt(mx, my)} ${pt(tx, ty)}Z`;
}

/** A point and the direction along a quadratic curve from p0 through p1 to p2, at t. */
function along(p0: [number, number], p1: [number, number], p2: [number, number], t: number) {
  const u = 1 - t;
  const x = u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0];
  const y = u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1];
  const dx = 2 * u * (p1[0] - p0[0]) + 2 * t * (p2[0] - p1[0]);
  const dy = 2 * u * (p1[1] - p0[1]) + 2 * t * (p2[1] - p1[1]);
  const l = Math.hypot(dx, dy) || 1;
  return { x, y, dx: dx / l, dy: dy / l };
}

/** Turns a unit vector by `deg` degrees. */
function turn(dx: number, dy: number, deg: number): [number, number] {
  const c = Math.cos(rad(deg));
  const s = Math.sin(rad(deg));
  return [dx * c - dy * s, dx * s + dy * c];
}

/** A circle as a path, so several can share one. */
const dot = (x: number, y: number, r: number) => `M${r1(x - r)},${r1(y)} a${r1(r)},${r1(r)} 0 1,0 ${r1(2 * r)},0 a${r1(r)},${r1(r)} 0 1,0 ${r1(-2 * r)},0Z`;

/** An ellipse as a path, turned `a` degrees about its centre. */
function oval(x: number, y: number, rx: number, ry: number, a = 0) {
  const pts: string[] = [];
  for (let k = 0; k < 24; k++) {
    const t = (k / 24) * Math.PI * 2;
    const [ex, ey] = [rx * Math.cos(t), ry * Math.sin(t)];
    const [qx, qy] = turn(ex, ey, a);
    pts.push(pt(x + qx, y + qy));
  }
  return `M${pts.join(" L")}Z`;
}

/**
 * A plant: `blade` is the leaf (holes in it are cut with the even-odd rule), `stem` the stalk, `shade` the half the
 * light falls on (drawn a little lighter), `vein` the ribs and veins (drawn as a stitched line), `stripe` light stripes.
 */
export type Plant = { blade: string; vein: string; stem?: string; shade?: string; stripe?: string; extra?: string; tips?: string };

/** A split leaf: a heart on a stalk, cut by slits from the edge towards the middle, and holes along the rib. */
export function monstera(): Plant {
  const cy = -66;
  const rx = 48;
  const ry = 44;
  const slits = [-48, -22, 4, 30, 150, 176, 202, 228];
  const pts: string[] = [];
  const half: string[] = [];
  for (let a = -90; a < 270; a += 1) {
    let k = 1 + 0.14 * Math.max(0, Math.cos(rad(a + 90))) ** 3;
    const notch = Math.abs(a - 90);
    if (notch < 16) k *= 0.6 + 0.4 * (notch / 16) ** 2;
    for (const s of slits) {
      const d = Math.abs(a - s);
      if (d < 4) k *= 0.4 + 0.6 * (d / 4) ** 1.4;
    }
    const p = pt(rx * k * Math.cos(rad(a)), cy + ry * k * Math.sin(rad(a)));
    pts.push(p);
    if (a >= 90) half.push(p);
  }
  // Holes along the rib, between the slits.
  const holes = [-35, -9, 17, 163, 189, 215].map((a) => {
    const x = rx * 0.5 * Math.cos(rad(a));
    const y = cy + ry * 0.5 * Math.sin(rad(a));
    return oval(x, y, 4.2, 2.2, a);
  });
  const veins = slits.map((s) => {
    const a = s + 13;
    const ex = rx * 0.86 * Math.cos(rad(a));
    const ey = cy + ry * 0.86 * Math.sin(rad(a));
    return `M0,${r1(cy + Math.sin(rad(a)) * 8)} Q${pt(ex * 0.5, (cy + ey) / 2 - 3)} ${pt(ex, ey)}`;
  });
  return {
    blade: `M${pts.join(" L")}Z ${holes.join(" ")}`,
    stem: `M-2.6,0 L-1.8,${r1(cy + ry * 0.62)} L1.8,${r1(cy + ry * 0.62)} L2.6,0Z`,
    shade: `M0,${r1(cy + ry * 0.62)} L${half.join(" L")} L0,${r1(cy - ry * 1.14)}Z ${holes.slice(3).join(" ")}`,
    vein: `M0,${r1(cy + ry * 0.62)} Q-2,${cy} 0,${r1(cy - ry * 1.05)} ${veins.join(" ")}`,
  };
}

/** A palm frond: a bending rib with narrow leaflets down both sides, shorter towards the tip. */
export function palm(): Plant {
  const p0: [number, number] = [0, 0];
  const p1: [number, number] = [12, -62];
  const p2: [number, number] = [-10, -114];
  const parts: string[] = [];
  const light: string[] = [];
  for (let i = 0; i < 17; i++) {
    const t = 0.12 + i * 0.052;
    const p = along(p0, p1, p2, t);
    for (const side of [-1, 1]) {
      const [dx, dy] = turn(p.dx, p.dy, side * (58 - t * 18));
      const len = 40 * (1 - t * 0.62);
      const w = 4.6 * (1 - t * 0.35);
      parts.push(lens(p.x, p.y, dx, dy, len, w));
      light.push(halfLens(p.x, p.y, dx, dy, len, w * side));
    }
  }
  const tip = along(p0, p1, p2, 1);
  parts.push(lens(tip.x, tip.y, tip.dx, tip.dy, 10, 3));
  const rib = `M${pt(...p0)} Q${pt(...p1)} ${pt(...p2)}`;
  return { blade: parts.join(" "), shade: light.join(" "), vein: rib };
}

/** A banana leaf: long and broad, torn here and there along its edge, with veins running out from the rib. */
export function banana(): Plant {
  const blade = "M0,-18 C-26,-30 -30,-84 0,-116 C30,-84 26,-30 0,-18Z";
  // The blade's half width at a height, read off its left edge (a cubic from (0,-18) to (0,-116)).
  const edge: Array<[number, number]> = [];
  for (let k = 0; k <= 60; k++) {
    const t = k / 60;
    const u = 1 - t;
    edge.push([-(3 * u * u * t * -26 + 3 * u * t * t * -30), u * u * u * -18 + 3 * u * u * t * -30 + 3 * u * t * t * -84 + t * t * t * -116]);
  }
  const half = (y: number) => {
    let best = edge[0];
    for (const e of edge) if (Math.abs(e[1] - y) < Math.abs(best[1] - y)) best = e;
    return best[0];
  };
  // Tears: thin wedges from the edge in, cut out of the blade with the even-odd rule.
  const tears = [
    [-1, -46, 0.7],
    [1, -60, 0.75],
    [-1, -78, 0.6],
    [1, -92, 0.5],
  ].map(([s, y, d]) => {
    const w = Math.min(half(y - 1), half(y + 2)) - 0.4;
    return `M${r1(s * w)},${y - 1} L${r1(s * w * (1 - d))},${y - 5} L${r1(s * w)},${y + 2}Z`;
  });
  const veins: string[] = ["M0,-18 L0,-112"];
  for (let y = -28; y > -104; y -= 6) {
    const w = half(y - 10) * 0.88;
    veins.push(`M0,${y} Q${r1(w * 0.5)},${y - 4} ${r1(w)},${y - 10} M0,${y} Q${r1(-w * 0.5)},${y - 4} ${r1(-w)},${y - 10}`);
  }
  return {
    blade: `${blade} ${tears.join(" ")}`,
    stem: "M-2.4,0 L-2,-20 L2,-20 L2.4,0Z",
    shade: "M0,-18 C-26,-30 -30,-84 0,-116Z",
    vein: veins.join(" "),
  };
}

/** A fern frond: a curving rib with small leaflets, ending in a curl. */
export function fern(): Plant {
  const p0: [number, number] = [0, 0];
  const p1: [number, number] = [-14, -60];
  const p2: [number, number] = [16, -104];
  const parts: string[] = [];
  for (let i = 0; i < 22; i++) {
    const t = 0.08 + i * 0.042;
    const p = along(p0, p1, p2, t);
    for (const side of [-1, 1]) {
      const [dx, dy] = turn(p.dx, p.dy, side * 74);
      const len = 22 * (1 - t * 0.7) + 3;
      parts.push(lens(p.x, p.y, dx, dy, len, 3.2));
      // Each leaflet is lobed: a smaller one on its back.
      if (t < 0.7) {
        const [bx, by] = turn(dx, dy, side * -34);
        parts.push(lens(p.x + dx * len * 0.35, p.y + dy * len * 0.35, bx, by, len * 0.34, 1.8));
      }
    }
  }
  const curl = "C22,-110 30,-104 26,-98 C23,-94 18,-98 21,-101";
  return { blade: parts.join(" "), vein: `M${pt(...p0)} Q${pt(...p1)} ${pt(...p2)} ${curl}` };
}

/** A philodendron: a heart-shaped leaf with a pointed tip and veins curving out to the edge. */
export function philodendron(): Plant {
  const blade = "M0,-34 C-18,-26 -46,-44 -40,-74 C-34,-100 -12,-106 0,-118 C12,-106 34,-100 40,-74 C46,-44 18,-26 0,-34Z";
  const veins = ["M0,-34 L0,-114"];
  for (const [y, w] of [
    [-44, 30],
    [-58, 34],
    [-74, 32],
    [-90, 22],
  ]) {
    veins.push(`M0,${y} Q${r1(w * 0.55)},${y - 4} ${w},${y - 14} M0,${y} Q${r1(-w * 0.55)},${y - 4} ${-w},${y - 14}`);
  }
  return {
    blade,
    stem: "M-2.2,0 L-1.6,-36 L1.6,-36 L2.2,0Z",
    shade: "M0,-34 C-18,-26 -46,-44 -40,-74 C-34,-100 -12,-106 0,-118Z",
    vein: veins.join(" "),
  };
}

/** A calathea: an oval leaf on a long stalk, feathered with light stripes either side of the rib. */
export function calathea(): Plant {
  const blade = "M0,-42 C-26,-48 -28,-98 0,-118 C28,-98 26,-48 0,-42Z";
  const stripes: string[] = [];
  for (let y = -52; y > -108; y -= 8) {
    const w = 20 * Math.sin(rad(((y + 42) / -76) * 180)) + 3;
    stripes.push(`M0,${y} L${r1(w * 0.8)},${y - 7} M0,${y} L${r1(-w * 0.8)},${y - 7}`);
  }
  return {
    blade,
    stem: "M-1.8,0 L-1.4,-44 L1.4,-44 L1.8,0Z",
    shade: "M0,-42 C-26,-48 -28,-98 0,-118Z",
    stripe: stripes.join(" "),
    vein: "M0,-44 L0,-116",
  };
}

/** A bromeliad: a rosette of strap leaves fanning out from the ground, with a red cup in the middle. */
export function bromeliad(): Plant {
  const leaves: string[] = [];
  const light: string[] = [];
  for (let i = 0; i < 9; i++) {
    const a = -76 + i * 19;
    const [dx, dy] = turn(0, -1, a);
    const len = 62 - Math.abs(a) * 0.26;
    leaves.push(lens(0, -4, dx, dy, len, 6.4));
    light.push(halfLens(0, -4, dx, dy, len, 6.4));
  }
  const cup =
    "M-10,-6 C-12,-20 -6,-34 0,-40 C6,-34 12,-20 10,-6Z M-16,-8 C-20,-18 -16,-26 -8,-30 C-10,-20 -8,-12 -6,-6Z M16,-8 C20,-18 16,-26 8,-30 C10,-20 8,-12 6,-6Z";
  return { blade: leaves.join(" "), shade: light.join(" "), vein: "", extra: cup };
}

/** A heliconia: a stalk with boat-shaped bracts stepping up it, left and right, each tipped with yellow. */
export function heliconia(): Plant {
  const bracts: string[] = [];
  const tips: string[] = [];
  const ys = [-34, -50, -64, -77, -88, -97];
  ys.forEach((y, i) => {
    const s = i % 2 ? 1 : -1;
    const l = 30 - i * 3.4;
    bracts.push(
      `M0,${y} C${r1(s * l * 0.3)},${y + 9} ${r1(s * l * 0.85)},${y + 6} ${r1(s * l)},${y - 7} C${r1(s * l * 0.6)},${y - 3} ${r1(s * l * 0.25)},${y - 4} 0,${y - 8}Z`,
    );
    tips.push(`M${r1(s * l)},${y - 7} C${r1(s * l * 0.86)},${y - 4} ${r1(s * l * 0.78)},${y - 3} ${r1(s * l * 0.7)},${y - 3.6}Z`);
  });
  const leaf = lens(0, -10, -0.82, -0.57, 44, 10);
  return { blade: leaf, vein: "M0,0 L0,-104", extra: bracts.join(" "), tips: tips.join(" ") };
}

/** A flower of five round petals and a centre, `r` across each petal from the middle. */
export function blossom(r: number): { petals: string; heart: string } {
  const petals = [0, 72, 144, 216, 288].map((a) => oval(Math.cos(rad(a - 90)) * r * 0.62, Math.sin(rad(a - 90)) * r * 0.62, r * 0.56, r * 0.42, a)).join(" ");
  return { petals, heart: dot(0, 0, r * 0.3) };
}

/** An orchid spray: an arching stem from (0, 0) with blossoms along it, opening towards the tip. */
export function orchid(): { stem: string; petals: string; lips: string; buds: string } {
  const p0: [number, number] = [0, 0];
  const p1: [number, number] = [6, -90];
  const p2: [number, number] = [62, -96];
  const petals: string[] = [];
  const lips: string[] = [];
  const buds: string[] = [];
  [0.42, 0.56, 0.7, 0.83].forEach((t, i) => {
    const p = along(p0, p1, p2, t);
    const x = p.x + 4;
    const y = p.y + 9;
    const r = 7 + i * 0.8;
    for (const a of [-90, -18, 54, 126, 198]) petals.push(oval(x + Math.cos(rad(a)) * r * 0.66, y + Math.sin(rad(a)) * r * 0.66, r * 0.62, r * 0.36, a));
    lips.push(oval(x, y + r * 0.32, r * 0.34, r * 0.42));
  });
  for (const t of [0.93, 1]) {
    const p = along(p0, p1, p2, t);
    buds.push(oval(p.x + 2, p.y + 4, 3.4, 4.4, 30));
  }
  return { stem: `M${pt(...p0)} Q${pt(...p1)} ${pt(...p2)}`, petals: petals.join(" "), lips: lips.join(" "), buds: buds.join(" ") };
}

/** A vine hanging from (0, 0), `len` long, with small heart leaves either side and, if `bloom`, flowers now and then. */
export function vine(len: number, bloom = false): Plant & { flowers: string; hearts: string } {
  const segs: string[] = ["M0,0"];
  const leaves: string[] = [];
  const light: string[] = [];
  const flowers: string[] = [];
  const hearts: string[] = [];
  const step = 16;
  for (let y = step, i = 0; y <= len; y += step, i++) {
    const x = (i % 2 ? 1 : -1) * 3;
    segs.push(`Q${r1(-x)},${y - step / 2} ${x},${y}`);
    const s = i % 2 ? 1 : -1;
    const [dx, dy] = turn(0, 1, s * -52);
    leaves.push(lens(x, y - 4, dx, dy, 13, 5.6));
    light.push(halfLens(x, y - 4, dx, dy, 13, 5.6 * s));
    if (bloom && i % 3 === 1) {
      const f = blossom(5.4);
      flowers.push(f.petals.replace(/(-?\d+\.?\d*),(-?\d+\.?\d*)/g, (_, a, b) => pt(+a - s * 7, +b + y + 2)));
      hearts.push(dot(-s * 7, y + 2, 1.7));
    }
  }
  return { blade: leaves.join(" "), shade: light.join(" "), vein: segs.join(" "), flowers: flowers.join(" "), hearts: hearts.join(" ") };
}

/** One wing of a butterfly, the right one, from the body at (0, 0). */
export const WING = {
  upper: "M0,-1 C8,-20 32,-26 33,-12 C34,-3 16,2 0,0Z",
  lower: "M0,0 C14,1 24,8 20,18 C16,26 4,16 0,2Z",
  spot: "M22,-13 a4,4 0 1,0 8,0 a4,4 0 1,0 -8,0Z",
  edge: "M3,-4 C10,-18 28,-22 30,-12",
};

/** A dragonfly seen from above, head up: a long body and two pairs of narrow wings. */
export const DRAGONFLY = {
  body: `${dot(0, -14, 3.4)} ${oval(0, -6, 2.6, 4.2)} M-1.4,-2 L-0.9,26 L0.9,26 L1.4,-2Z`,
  front: `${oval(-15, -7, 14, 3, -8)} ${oval(15, -7, 14, 3, 8)}`,
  back: `${oval(-14, 0, 13, 3.2, 10)} ${oval(14, 0, 13, 3.2, -10)}`,
};

/** A small round-capped mushroom cluster growing from (0, 0). */
export const MUSHROOMS = {
  stems: "M-9,0 L-8,-14 L-4,-14 L-3,0Z M3,0 L4,-22 L9,-22 L10,0Z M13,0 L13.6,-8 L16,-8 L16.6,0Z",
  caps: "M-15,-13 C-14,-24 2,-24 3,-13Z M-4,-21 C-3,-36 19,-36 20,-21Z M10,-7 C10,-14 19,-14 19.6,-7Z",
  spots: `${dot(-9, -18, 1.6)} ${dot(-3, -16, 1.2)} ${dot(4, -28, 2)} ${dot(12, -30, 1.6)} ${dot(15, -25, 1.4)} ${dot(14, -11, 1)}`,
};

/** A water drop, its point at (0, 0). */
export const DROP = "M0,0 C2.6,4 4,6.4 4,8.6 C4,11 2.2,12.6 0,12.6 C-2.2,12.6 -4,11 -4,8.6 C-4,6.4 -2.6,4 0,0Z";

/** A frog sitting, facing the reader, its feet on (0, 0). */
export const FROG = {
  body: "M-24,0 C-30,-6 -28,-26 -14,-32 C-6,-36 6,-36 14,-32 C28,-26 30,-6 24,0Z",
  eyes: `${dot(-12, -34, 8)} ${dot(12, -34, 8)}`,
  pupils: `${dot(-12, -35, 3.6)} ${dot(12, -35, 3.6)}`,
  belly: "M-14,0 C-16,-8 -12,-18 0,-19 C12,-18 16,-8 14,0Z",
  feet: "M-30,0 C-34,-4 -28,-10 -20,-7 L-14,0Z M30,0 C34,-4 28,-10 20,-7 L14,0Z",
  throat: "M-8,-12 C-8,-4 8,-4 8,-12 C4,-9 -4,-9 -8,-12Z",
  smile: "M-9,-21 Q0,-15 9,-21",
};

/** A parrot perched, facing left, its feet on (0, 0). */
export const PARROT = {
  tail: "M4,-6 C6,10 10,30 6,44 C2,46 -2,44 -2,40 C0,26 -2,10 -4,-4Z",
  body: "M-12,-30 C-20,-22 -18,-4 -6,2 C4,6 12,-2 12,-16 C12,-30 4,-42 -6,-42 C-14,-42 -18,-38 -12,-30Z",
  wing: "M-4,-30 C8,-30 14,-14 10,2 C6,8 0,6 -2,-2 C-4,-12 -8,-22 -4,-30Z",
  head: "M-18,-40 C-20,-52 -8,-58 0,-52 C4,-48 4,-40 -2,-36 C-8,-34 -16,-34 -18,-40Z",
  beak: "M-18,-46 C-26,-46 -28,-38 -22,-34 C-22,-38 -20,-40 -17,-40Z",
  eye: dot(-9, -46, 2.4),
  cheek: oval(-11, -42, 4.6, 3.2, -10),
  feet: "M-8,0 L-6,-3 L-2,-3 L0,0Z M0,0 L2,-3 L6,-3 L8,0Z",
};

/** A snail, crawling left, its foot on (0, 0). */
export const SNAIL = {
  foot: "M-26,0 C-28,-4 -24,-8 -18,-8 L14,-8 C20,-8 24,-4 22,0Z",
  head: "M-24,-6 C-28,-10 -28,-18 -22,-20 C-18,-20 -16,-14 -16,-8Z",
  horns: "M-24,-18 L-30,-30 M-20,-19 L-22,-32",
  tips: `${dot(-30, -31, 2)} ${dot(-22, -33, 2)}`,
  shell: dot(2, -20, 15),
  spiral: "M2,-20 C6,-20 7,-25 3,-26 C-3,-27 -6,-20 -2,-15 C3,-10 12,-14 12,-21 C12,-30 2,-35 -6,-31",
};

/** A leaf that falls, as a small lens from (0, 0). */
export const FALLING = lens(0, 0, 0.6, -0.8, 16, 5.2);
