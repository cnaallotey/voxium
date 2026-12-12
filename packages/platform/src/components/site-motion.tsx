"use client";

import { animate, createTimeline, onScroll, stagger, utils, waapi, type Timeline } from "animejs";
import { usePathname } from "next/navigation";
import { useRef, type ReactNode } from "react";
import { EASE, SWAY, all, light, scrub, useMotionBeforePaint } from "@/lib/motion";
import { PRELUDE_ID } from "@/lib/motion-prelude";

/*
 * The motion of the public site's pages, on anime.js: the opening of each page, what moves with the scroll, and the
 * small loops in the copy. It is built again for each page the person opens. Scenes with their own script (the felt
 * cast, the jungle, the product mock, the 3D diagrams) bring their own motion.
 *
 * On phones and touch tablets (LIGHT) nothing is tied to the scroll and nothing is blurred: moving a section with the
 * scroll repaints all of it, felt filters included, on every frame. There each block comes in once, on the compositor,
 * the first time it is seen, and the loops that only decorate hold still.
 */

/** Lists whose items come in one after another as they scroll up. */
const LISTS = ".mk-cards, .mk-stats, .mk-plans, .mk-steps, .mk-rules, .mk-case-row, .mk-timeline, .mk-start-steps, .mk-trust, .mk-svc-list";

type Params = Parameters<typeof animate>[1];
const rise = (dy = 26, blur = 6): Params => (light() ? { opacity: [0, 1], y: [dy, 0] } : { opacity: [0, 1], y: [dy, 0], filter: [`blur(${blur}px)`, "blur(0px)"] });

/** On phones: comes in once, natively, the first time it is seen. */
function arrive(targets: Element | Element[], dy = 18, delay = 0) {
  const t = (Array.isArray(targets) ? targets : [targets]) as HTMLElement[];
  if (!t.length) return;
  waapi.animate(t, {
    opacity: [0, 1],
    translate: [`0 ${dy}px`, "0 0"],
    duration: 650,
    delay,
    ease: "out(3)",
    autoplay: onScroll({ target: t[0], enter: "end-=8% start", repeat: false }),
  });
}

/** The opening: the headline, then what is beside and under it, as one timeline. */
function opening(root: HTMLElement): Timeline {
  const tl = createTimeline({ defaults: { ease: EASE, duration: 1000 } });
  const add = (selector: string, params: Params, at: number, gap = 0) => {
    const targets = all(root, selector);
    if (!targets.length) return;
    utils.set(targets, { opacity: 0 });
    tl.add(targets, params, gap ? stagger(gap, { start: at }) : at);
  };
  // The home headline holds its lines as spans: the first rises, the softer second comes into focus after it.
  const display = all(root, ".mk-hero .mk-display");
  if (display.length) utils.set(display, { opacity: 1 });
  add(".mk-hero .mk-display > span:not(.soft)", { ...rise(44, 10), duration: 1100 }, 0, 120);
  add(".mk-hero .mk-display > .soft", light() ? { opacity: [0.2, 1], y: [10, 0], duration: 1200 } : { opacity: [0.2, 1], filter: ["blur(14px)", "blur(0px)"], y: [10, 0], duration: 1600 }, 450);
  add(".mk-hero-top", { ...rise(), duration: 900 }, 0);
  add(".mk-hero-side .mk-sub", rise(), 200);
  add(".mk-hero-side .mk-actions", rise(), 300);
  add(".mk-hero-after .mk-logos", rise(), 450);
  add(".mk-hero-after .mk-logo-chip", light() ? { opacity: [0, 1], y: [14, 0], duration: 700 } : { opacity: [0, 1], y: [14, 0], scale: [0.94, 1], filter: ["blur(4px)", "blur(0px)"], duration: 800 }, 500, 70);
  // Inner pages: the title, then the text and actions beside it.
  add(".mk-page-hero h1", { ...rise(34, 8), duration: 1100 }, 0);
  add(".mk-page-hero .mk-wrap > .mk-sub", rise(), 150);
  add(".mk-page-hero-side > *", rise(), 200, 100);
  return tl;
}

/** What moves with the scroll: sheets settle, blocks and list items rise in, headings come into focus. */
function scrolling(root: HTMLElement) {
  if (light()) return arriving(root);
  for (const s of all(root, "main > section:not(.mk-hero, .mk-hero-after), .mk-footer")) {
    animate(s, { y: [70, 0], scale: [0.95, 1], ease: "outQuad", autoplay: scrub(s, "end start", "end 38%") });
  }
  // Items of a list each start a little later than the one before, the fourth and after together.
  const inList = new Set<Element>();
  for (const list of all(root, LISTS)) {
    Array.from(list.children).forEach((item, i) => {
      inList.add(item);
      const k = Math.min(i, 3) * 10;
      animate(item, { opacity: [0, 1], y: [14, 0], ease: "outQuad", autoplay: scrub(item, `end ${k}%`, `end ${70 + k}%`) });
    });
  }
  for (const el of all(root, "[data-reveal]")) {
    if (inList.has(el)) continue;
    animate(el, { opacity: [0, 1], y: [22, 0], ease: "outQuad", autoplay: scrub(el, "end start", "end 55%") });
  }
  for (const el of all(root, ".mk-eyebrow")) animate(el, { opacity: [0, 1], ease: "linear", autoplay: scrub(el, "end start", "end 60%") });
  for (const h of all(root, ".mk-head h2, .mk-close h2")) {
    animate(h, { opacity: [0.25, 1], filter: ["blur(14px)", "blur(0px)"], ease: "outQuad", autoplay: scrub(h, "end 10%", "end-=35% start") });
  }
  for (const art of all(root, ".mk-case-art, .mk-tool-art, .mk-principle-art")) {
    animate(art, { opacity: [0, 1], y: [48, 0], ease: "outQuad", autoplay: scrub(art, "end start", "end 60%") });
  }
  for (const scene of all(root, ".felt-scene .felt")) {
    animate(scene, { opacity: [0, 1], y: [60, 0], ease: "outQuad", autoplay: scrub(scene, "end start", "end 80%") });
  }
  // The app icons pop up in pairs and keep floating, each a little behind the one before.
  all(root, ".mk-apps li").forEach((li, i) => {
    const k = i % 2 ? 20 : 10;
    animate(li, { opacity: [0, 1], scale: [0.4, 1], ease: "outBack(1.4)", autoplay: scrub(li, `end ${k}%`, `end ${60 + k}%`) });
    waapi.animate(li, { translate: ["0 0", "0 -8px", "0 0"], duration: 6000, delay: -i * 700, ease: SWAY, loop: true });
  });
  // A line that arrives as its card comes up, once.
  for (const a of all(root, ".ask-a")) {
    utils.set(a, { opacity: 0 });
    animate(a, { ...rise(), duration: 800, delay: 300, ease: EASE, autoplay: onScroll({ target: a, enter: "end-=10% start", repeat: false }) });
  }
}

/** On phones: what scrolling() does with the scroll, each block once as it comes up, and nothing that moves a whole sheet. */
function arriving(root: HTMLElement) {
  const done = new Set<Element>();
  for (const list of all(root, LISTS)) {
    Array.from(list.children).forEach((item, i) => {
      done.add(item);
      arrive(item, 14, Math.min(i, 3) * 70);
    });
  }
  const once = (selector: string, dy?: number) => {
    for (const el of all(root, selector)) {
      if (done.has(el)) continue;
      done.add(el);
      arrive(el, dy);
    }
  };
  once("[data-reveal]");
  once(".mk-head h2, .mk-close h2", 10);
  once(".mk-case-art, .mk-tool-art, .mk-principle-art", 28);
  once(".felt-scene .felt", 0);
  once(".mk-apps li", 8);
  for (const a of all(root, ".ask-a")) arrive(a, 26, 300);
}

/** The desk on the home page: it zooms in as it comes up and out as it leaves, glare crosses the glass, the screen wakes. */
function desk(root: HTMLElement) {
  const phone = light();
  for (const rig of phone ? [] : all(root, ".dk-rig")) {
    animate(rig, {
      keyframes: { "0%": { scale: 0.7 }, "8%": { scale: 0.7 }, "46%": { scale: 1, ease: "inOutQuad" }, "64%": { scale: 1 }, "100%": { scale: 0.82, ease: "inQuad" } },
      ease: "linear",
      autoplay: scrub(rig, "end start", "start end", 0.15),
    });
  }
  for (const glare of phone ? [] : all(root, ".dk-glare")) animate(glare, { x: ["0%", "220%"], ease: "inOutSine", autoplay: scrub(glare, "center start", "center end") });
  // The screen switches on the first time it is seen: a white line opens to a flash, and the dark fades out.
  for (const off of all(root, ".dk-off")) {
    utils.set(off, { opacity: 1 });
    createTimeline({ autoplay: onScroll({ target: off, enter: "end-=15% start", repeat: false }) })
      .add(off, { "--line-o": [0, 1, 0.8, 0], "--line-sx": [0.2, 1, 1, 1], "--line-sy": [0.006, 0.006, 1, 1], duration: 1100, ease: "outQuad" }, 0)
      .add(off, { opacity: [1, 0], duration: 550, ease: "outQuad" }, 550);
  }
}

/** Small loops in the copy, and the strips that run sideways. */
function loops(root: HTMLElement): () => void {
  const phone = light();
  const pulse = (selector: string, low: number, duration: number) => {
    const t = all(root, selector);
    if (t.length && !phone) waapi.animate(t, { opacity: [1, low, 1], duration, ease: SWAY, loop: true });
  };
  pulse(".mk-eyebrow .sq", 0.45, 4000);
  pulse(".mk-hero-top .live i", 0.3, 1800);
  pulse(".snip .chip i", 0.35, 2400);

  // Carets blink: shown, then hidden, half the time each. The request caret is drawn by ::after, so it reads a variable.
  const blink = (t: HTMLElement[], prop: string, half: number) => {
    if (t.length) animate(t, { [prop]: [{ to: 0, duration: 0, delay: half }, { to: 1, duration: 0, delay: half }], loop: true });
  };
  blink(all(root, ".caret"), "opacity", 500);
  blink(all(root, ".snip-req"), "--caret", 600);

  // The light that sweeps across each logo chip now and then.
  (phone ? [] : all(root, ".mk-logo-chip")).forEach((chip, i) => {
    animate(chip, { "--shine": [{ to: "-130%", duration: 4900 }, { to: "130%", duration: 1050, ease: "inOutSine" }, { to: "130%", duration: 1050 }], delay: i * 450, loop: true });
  });

  const glow = all(root, ".mk-glow");
  if (glow.length && !phone) {
    waapi.animate(glow, { opacity: [0.85, 1], transform: ["translate(-50%, -10%) scale(1)", "translate(-50%, -12%) scale(1.06)"], duration: 4500, ease: SWAY, loop: true, alternate: true });
  }

  // Strips that run sideways for ever, and stop under the pointer so a name can be read.
  const off: Array<() => void> = [];
  const strip = (track: string, hover: string, to: string, duration: number) => {
    for (const t of all(root, track)) {
      const run = waapi.animate(t, { transform: ["translateX(0)", to], duration, ease: "linear", loop: true });
      const area = t.closest(hover) ?? t;
      const stop = () => run.pause();
      const go = () => run.resume();
      area.addEventListener("pointerenter", stop);
      area.addEventListener("pointerleave", go);
      off.push(() => {
        area.removeEventListener("pointerenter", stop);
        area.removeEventListener("pointerleave", go);
      });
    }
  };
  strip(".mk-marquee-track", ".mk-marquee", "translateX(calc(-50% - 6px))", 38000);
  strip(".mk-lang-track", ".mk-lang-row", "translateX(-50%)", 90000);

  // Tabs made of radio buttons: the panel that opens rises in.
  const tab = (e: Event) => {
    const input = e.target as Element;
    if (!input.matches?.(".mk-tab-input")) return;
    const panel = all(input.closest(".mk-tabs") ?? root, ".mk-tab-panel").find((p) => getComputedStyle(p).display !== "none");
    if (panel) animate(panel, { opacity: [0, 1], y: [16, 0], duration: 500, ease: EASE });
  };
  root.addEventListener("change", tab);
  off.push(() => root.removeEventListener("change", tab));
  return () => off.forEach((f) => f());
}

/** The public site's root, `.mk`, with its motion. */
export function SiteMotion({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const path = usePathname();
  useMotionBeforePaint(
    ref,
    (_scope, el) => {
      const root = el as HTMLDivElement;
      opening(root);
      document.getElementById(PRELUDE_ID)?.remove();
      scrolling(root);
      desk(root);
      return loops(root);
    },
    [path],
  );
  return (
    <div ref={ref} className="mk">
      {children}
    </div>
  );
}
