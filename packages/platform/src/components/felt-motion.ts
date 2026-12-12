import { animate, createAnimatable, createTimeline, createTimer, onScroll, spring, stagger, utils, waapi, type AnimationParams } from "animejs";
import { EASE, SWAY, all, light, ms, playInView, type Playable } from "@/lib/motion";

/*
 * The life of a felt scene (felt.tsx), on anime.js. The cast pops up on a spring the first time the scene is seen; each
 * of them breathes, blinks now and then, watches the pointer, and hops when poked. The setting moves too: message trails
 * run, sparkles glint, clouds drift and the sun turns; in the jungle, leaves sway, flowers nod, butterflies and a
 * dragonfly flit, the frog puffs and blinks, the parrot pecks, the snail creeps along its log and leaves fall. Loops only
 * play while the scene is on screen. Times in data-d and data-dl (seconds) set a part's length and offset.
 *
 * On phones and touch tablets (LIGHT) the setting and the cast's breathing hold still: each frame of a loop inside the
 * felt redraws its filters, which a phone cannot do sixty times a second. The entrance, blinks, hops and stories stay.
 */

type Targets = Array<HTMLElement | SVGElement>;

/** Keyframes shared with the CSS 3D jungle (jungle.tsx), which has the same frog and parrot. */
export const CRITTERS = {
  peck: { keyframes: { "0%": { rotate: 0 }, "40%": { rotate: 0 }, "50%": { rotate: -16 }, "60%": { rotate: 4 }, "70%": { rotate: -10 }, "100%": { rotate: 0 } }, duration: 2800, ease: SWAY, loop: true },
  puff: {
    keyframes: { "0%": { scaleX: 1, scaleY: 1 }, "60%": { scaleX: 1, scaleY: 1 }, "70%": { scaleX: 1.7, scaleY: 2.4 }, "80%": { scaleX: 1, scaleY: 1 }, "88%": { scaleX: 1.5, scaleY: 2 }, "100%": { scaleX: 1, scaleY: 1 } },
    duration: 3400,
    ease: SWAY,
    loop: true,
  },
  blink: { keyframes: { "0%": { scaleY: 1 }, "90%": { scaleY: 1 }, "93%": { scaleY: 0.1 }, "96%": { scaleY: 1 }, "100%": { scaleY: 1 } }, duration: 5200, ease: "linear", loop: true },
} satisfies Record<string, AnimationParams>;

/** A wing beat, the dragonfly's blur, and the parrot's tail: short loops there and back, natively. */
export const tail = (t: Targets) => waapi.animate(t, { transform: ["rotate(-4deg)", "rotate(6deg)"], duration: 3600, ease: SWAY, loop: true, alternate: true });
export const buzz = (t: Targets) => waapi.animate(t, { transform: ["scale(1, 1)", "scale(0.9, 0.6)"], duration: 80, ease: "linear", loop: true, alternate: true });

/** The settings' parts: trails, sparkles, clouds and sun, and the felt jungle. */
function setting(svg: SVGSVGElement): Playable[] {
  const loops: Playable[] = [];
  const some = (selector: string) => all<SVGElement>(svg, selector);
  const add = <T extends Playable>(t: Targets, make: (t: Targets) => T) => {
    if (t.length) loops.push(make(t));
  };
  add(some(".felt-flow"), (t) => waapi.animate(t, { strokeDashoffset: [0, -20], duration: 1100, ease: "linear", loop: true }));
  add(some(".felt-spark"), (t) => waapi.animate(t, { transform: ["scale(0.55)", "scale(1)", "scale(0.55)"], opacity: [0.45, 1, 0.45], duration: 3200, delay: stagger(-900), ease: SWAY, loop: true }));
  add(some(".felt-drift"), (t) => waapi.animate(t, { translate: ["0px 0px", "26px 0px", "0px 0px"], duration: 14000, delay: (el) => ms(el, "dl"), ease: SWAY, loop: true }));
  add(some(".felt-sun-rays"), (t) => waapi.animate(t, { transform: ["rotate(0deg)", "rotate(360deg)"], duration: 40000, ease: "linear", loop: true }));

  // The jungle: plants sway from their stems at their own pace, flowers nod.
  add(some(".felt-sway"), (t) =>
    waapi.animate(t, { transform: ["rotate(-2.5deg)", "rotate(2.5deg)"], duration: (el) => ms(el, "d", 5000), delay: (el) => ms(el, "dl"), ease: SWAY, loop: true, alternate: true }),
  );
  add(some(".felt-nod"), (t) => waapi.animate(t, { transform: ["rotate(-8deg) scale(0.96)", "rotate(8deg) scale(1.04)"], duration: 4600, delay: (el) => ms(el, "dl"), ease: SWAY, loop: true, alternate: true }));
  // Butterflies drift about while their wings beat; the dragonfly darts and hovers, wings a blur.
  add(some(".felt-flutter"), (t) =>
    waapi.animate(t, { translate: ["0px 0px", "-46px -22px", "-12px -40px", "34px -14px", "0px 0px"], duration: 11000, delay: (el) => ms(el, "dl"), ease: "inOutQuad", loop: true }),
  );
  add(some(".felt-wing"), (t) => waapi.animate(t, { transform: ["scale(1, 1)", "scale(0.18, 1)"], duration: 220, ease: SWAY, loop: true, alternate: true }));
  add(some(".felt-dart"), (t) =>
    animate(t, {
      keyframes: {
        "0%": { x: 0, y: 0 },
        "12%": { x: -70, y: 18 },
        "18%": { x: -76, y: 14 },
        "34%": { x: -76, y: 14 },
        "46%": { x: 40, y: -20 },
        "52%": { x: 46, y: -24 },
        "66%": { x: 46, y: -24 },
        "80%": { x: -10, y: 30 },
        "86%": { x: -8, y: 28 },
        "94%": { x: -8, y: 28 },
        "100%": { x: 0, y: 0 },
      },
      duration: 13000,
      ease: "inOutSine",
      loop: true,
    }),
  );
  add(some(".felt-buzz"), buzz);
  // The frog puffs its throat and blinks; the parrot pecks and flicks its tail.
  add(some(".felt-frog-throat"), (t) => animate(t, CRITTERS.puff));
  add(some(".felt-frog-eyes"), (t) => animate(t, CRITTERS.blink));
  add(some(".felt-parrot-head"), (t) => animate(t, CRITTERS.peck));
  add(some(".felt-parrot-tail"), tail);
  // The snail creeps to the end of its log, turns round, creeps back and turns again.
  add(some(".felt-crawl"), (t) =>
    animate(t, {
      keyframes: { "0%": { x: 0, scaleX: 1 }, "48%": { x: -150, scaleX: 1 }, "50%": { x: -150, scaleX: -1 }, "98%": { x: 0, scaleX: -1 }, "100%": { x: 0, scaleX: 1 } },
      duration: 48000,
      ease: "linear",
      loop: true,
    }),
  );
  // Leaves fall, turning, and fade out near the ground.
  add(some(".felt-fall"), (t) =>
    animate(t, {
      keyframes: {
        "0%": { opacity: 0, x: 0, y: 0, rotate: 0 },
        "8%": { opacity: 1 },
        "30%": { x: 30, y: 60, rotate: 120 },
        "55%": { x: -10, y: 120, rotate: 220 },
        "80%": { x: 24, y: 172, rotate: 330, opacity: 1 },
        "92%": { x: 12, y: 196, rotate: 380, opacity: 0 },
        "100%": { x: 12, y: 196, rotate: 380, opacity: 0 },
      },
      duration: 12000,
      delay: (el: unknown) => ms(el as Element, "dl"),
      ease: "linear",
      loop: true,
    }),
  );
  return loops;
}

/** Brings a felt SVG to life, with `extra` loops such as a story. Returns the cleanup for its listeners; anime.js undoes the rest. */
export function feltMotion(svg: SVGSVGElement, extra: Playable[] = []): () => void {
  const chars = all<SVGGElement>(svg, ".felt-char");
  let seen = false;

  // The cast pops up one by one the first time the scene is seen.
  if (chars.length) {
    utils.set(chars, { opacity: 0, y: 36, scale: 0.5 });
    createTimeline({ autoplay: onScroll({ target: svg as unknown as HTMLElement, enter: "end 35%", repeat: false }) })
      .add(chars, { y: 0, scale: 1, ease: spring({ bounce: 0.45, duration: 700 }) }, stagger(110, { start: 150 }))
      .add(chars, { opacity: 1, duration: 300, ease: "linear" }, stagger(110, { start: 150 }));
  }

  const still = light();
  const loops: Playable[] = [...(still ? [] : setting(svg)), ...extra];
  const bobs = still ? [] : all<SVGGElement>(svg, ".felt-bob");
  if (bobs.length) {
    loops.push(waapi.animate(bobs, { transform: ["none", "translateY(-3px) scale(1.012, 0.986)", "none"], duration: 3800, delay: stagger(-700), ease: SWAY, loop: true }));
  }

  // Each of the cast blinks on its own rhythm: the lids close, the shine goes, and both come back.
  for (const el of chars) {
    const lids = all<SVGElement>(el, ".felt-eye > ellipse");
    const shine = all<SVGElement>(el, ".felt-eye > circle");
    if (!lids.length && !shine.length) continue;
    loops.push(
      createTimer({
        duration: utils.random(2200, 6400),
        loop: true,
        onLoop: () => {
          if (lids.length) animate(lids, { scaleY: [1, 0.08, 1], duration: 170, ease: "inOutQuad" });
          if (shine.length) animate(shine, { opacity: [{ to: 0, duration: 60 }, { to: (s: unknown) => Number((s as Element).getAttribute("opacity") ?? 1), duration: 110, delay: 40 }] });
        },
      }),
    );
  }

  // The eyes follow the pointer, a little behind it.
  const eyes = chars.map((el) => ({
    face: el.querySelector(".felt-face"),
    look: createAnimatable(el, { "--ex": 0, "--ey": 0, unit: "px", duration: 260, ease: "out(3)" }),
  }));
  const move = (e: PointerEvent) => {
    if (!seen) return;
    for (const { face, look } of eyes) {
      if (!face) continue;
      const r = face.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      const d = Math.hypot(dx, dy) || 1;
      const k = Math.min(1, d / 220);
      look["--ex"]((dx / d) * 5 * k);
      look["--ey"]((dy / d) * 3.6 * k);
    }
  };

  // Poked, one hops: it squashes, springs up, lands and settles, smiling the while.
  const poke = (e: PointerEvent) => {
    const el = (e.target as Element).closest<SVGGElement>(".felt-char");
    const hop = el?.querySelector<SVGGElement>(".felt-hop");
    if (!el || !hop) return;
    el.classList.add("happy");
    animate(hop, {
      keyframes: [
        { scaleX: 1.06, scaleY: 0.9, duration: 165, ease: "outQuad" },
        { y: -34, scaleX: 0.97, scaleY: 1.05, duration: 225, ease: EASE },
        { y: 0, scaleX: 1.05, scaleY: 0.93, duration: 195, ease: "inQuad" },
        { scaleX: 1, scaleY: 1, duration: 165, ease: "outQuad" },
      ],
      onComplete: () => el.classList.remove("happy"),
    });
  };

  playInView(svg, loops, (on) => {
    seen = on;
  });
  window.addEventListener("pointermove", move, { passive: true });
  svg.addEventListener("pointerdown", poke);
  return () => {
    window.removeEventListener("pointermove", move);
    svg.removeEventListener("pointerdown", poke);
  };
}
