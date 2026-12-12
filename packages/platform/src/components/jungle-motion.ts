import { animate, createTimeline, stagger, waapi, type AnimationParams } from "animejs";
import { all, light, ms, playInView, scrub, SWAY, type Playable } from "@/lib/motion";
import { buzz, CRITTERS, tail } from "./felt-motion";

/*
 * The life of the CSS 3D jungle (jungle.tsx), on anime.js. With the scroll, leaves grow out from their stems as a piece
 * comes up, a clump beside a heading turns in depth and a canopy unfolds down from the sheet's edge. While it is on
 * screen, leaves sway and bend towards and away from the reader, vines swing, dew gathers and drips, butterflies loop
 * round their box with wings beating in 3D, a dragonfly darts and hovers, and the parrot and frog do what the felt
 * ones do (felt-motion.ts). Times in data-d and data-dl (seconds) set a part's length and offset.
 *
 * On phones and touch tablets (LIGHT) the jungle is still: it is drawn flat there (jungle.css), fully grown.
 */

type Targets = Array<HTMLElement | SVGElement>;
type Point = [number, number];

/** Flight loops, in percent of the clump's box: [moment 0-100, x, y]. Repeated points are hovers. */
const FLIGHTS: Record<string, { ms: number; path: Array<[number, ...Point]> }> = {
  a: { ms: 17000, path: [[0, 14, 52], [24, 44, 30], [50, 26, 14], [76, 52, 40], [100, 14, 52]] },
  b: { ms: 19000, path: [[0, 40, 20], [30, 16, 40], [55, 50, 56], [80, 28, 30], [100, 40, 20]] },
  c: { ms: 26000, path: [[0, 6, 8], [25, 30, 30], [50, 64, 4], [75, 88, 26], [100, 6, 8]] },
  d: { ms: 15000, path: [[0, 12, 10], [10, 30, 18], [24, 30, 18], [34, 58, 6], [50, 58, 6], [60, 82, 20], [74, 82, 20], [86, 46, 12], [100, 12, 10]] },
  e: { ms: 18000, path: [[0, 86, 14], [12, 64, 4], [28, 64, 4], [40, 22, 18], [56, 22, 18], [70, 8, 6], [84, 8, 6], [100, 86, 14]] },
};

/** A flight path as percent keyframes on --fx and --fy, which jungle.css reads as the box's translate. */
const flight = (key: string): AnimationParams => {
  const f = FLIGHTS[key] ?? FLIGHTS.a;
  return {
    keyframes: Object.fromEntries(f.path.map(([at, x, y]) => [`${at}%`, { "--fx": `${x}%`, "--fy": `${y}%` }])),
    duration: f.ms,
    ease: SWAY,
    loop: true,
  };
};

/** Brings a jungle piece (.jg) to life. */
export function jungleMotion(jg: HTMLElement) {
  if (light()) return;
  const rig = jg.querySelector<HTMLElement>(".jg-rig");
  const leaves = all(jg, ".jg-leaf");
  const canopy = jg.classList.contains("jg-canopy");

  // Leaves grow from their stems as the piece comes up, a few at a time; the canopy unfolds down with them.
  const grow = createTimeline({ autoplay: scrub(jg, "end start", canopy ? "55% start" : "40% start", 0.3), defaults: { ease: "linear" } });
  for (const leaf of leaves) {
    const at = Number(leaf.dataset.g ?? 0) * 14;
    grow.add(leaf, { "--g": [0.15, 1], duration: 1000 - at }, at);
  }
  if (rig && canopy) grow.add(rig, { rotateX: [-72, 0], duration: 1000 }, 0);
  // A clump beside a heading turns in depth all the way through, so near leaves slide over far ones.
  if (rig && !canopy) animate(rig, { rotateY: [16, -10], rotateX: [5, -4], ease: "linear", autoplay: scrub(jg, "end start", "start end", 0.3) });

  const loops: Playable[] = [];
  const add = (t: Targets, make: (t: Targets) => Playable) => {
    if (t.length) loops.push(make(t));
  };
  const some = (selector: string) => all<HTMLElement | SVGElement>(jg, selector);
  const time = (fallback: number) => ({ duration: (el: Element) => ms(el, "d", fallback), delay: (el: Element) => ms(el, "dl") });

  add(some(".jg-sway"), (t) =>
    waapi.animate(t, { transform: ["rotateZ(-3.5deg) rotateX(12deg)", "rotateZ(3.5deg) rotateX(-14deg)"], ...time(5000), ease: SWAY, loop: true, alternate: true }),
  );
  add(some(".jg-vine svg"), (t) =>
    waapi.animate(t, { transform: ["rotateZ(5deg) rotateY(-40deg)", "rotateZ(-5deg) rotateY(40deg)"], ...time(6000), ease: SWAY, loop: true, alternate: true }),
  );

  // Dew: gathers at a leaf tip, swells, falls through the band and is gone.
  const fall = jg.clientHeight * 0.3;
  for (const drop of some(".jg-drop")) {
    const bead = drop.querySelector("svg");
    if (!bead) continue;
    drop.style.opacity = "1";
    loops.push(
      animate(bead, {
        keyframes: {
          "0%": { opacity: 0, y: 0, scaleX: 0.2, scaleY: 0.2 },
          "30%": { opacity: 1, y: 0, scaleX: 1, scaleY: 1 },
          "62%": { opacity: 1, y: 2, scaleX: 1.08, scaleY: 1 },
          "84%": { opacity: 1, y: fall, scaleX: 0.9, scaleY: 1.1 },
          "90%": { opacity: 0, y: fall * 1.13 },
          "100%": { opacity: 0, y: fall * 1.13 },
        },
        duration: ms(drop, "d", 6000),
        delay: ms(drop, "dl"),
        ease: "inQuad",
        loop: true,
      }),
    );
  }

  // Butterflies and the dragonfly: a box the size of the piece carries each round its loop.
  for (const box of some(".jg-flight")) {
    const key = [...box.classList].find((c) => c in FLIGHTS) ?? "a";
    loops.push(animate(box, flight(key)));
  }
  add(some(".jg-fly"), (t) =>
    waapi.animate(t, {
      transform: ["translateZ(40px) rotateX(50deg) rotateZ(-14deg) translateY(0px)", "translateZ(40px) rotateX(50deg) rotateZ(10deg) translateY(-8px)"],
      duration: 1300,
      ease: SWAY,
      loop: true,
      alternate: true,
    }),
  );
  add(some(".jg-wing.r"), (t) => waapi.animate(t, { transform: ["rotateY(6deg)", "rotateY(74deg)"], duration: 200, ease: SWAY, loop: true, alternate: true }));
  add(some(".jg-wing.l"), (t) => waapi.animate(t, { transform: ["rotateY(174deg)", "rotateY(106deg)"], duration: 200, ease: SWAY, loop: true, alternate: true }));
  add(some(".jg-buzz"), buzz);

  // The parrot pecks and flicks its tail; the frog puffs its throat and blinks.
  add(some(".jg-phead"), (t) => animate(t, CRITTERS.peck));
  add(some(".jg-tail"), tail);
  add(some(".jg-throat"), (t) => animate(t, CRITTERS.puff));
  add(some(".jg-pupils"), (t) => animate(t, { ...CRITTERS.blink, delay: stagger(1700) }));

  playInView(jg, loops);
  return () => {
    for (const drop of some(".jg-drop")) drop.style.removeProperty("opacity");
  };
}
