import { createScope, cubicBezier, onScroll, utils, type Scope, type ScrollObserver } from "animejs";
import { useEffect, useLayoutEffect, type DependencyList, type RefObject } from "react";

/*
 * The site's motion, on anime.js. Every moving part is built in a scope on a root element, so it is undone when the
 * element goes, when its inputs change, or when the person turns on reduced motion (nothing is built while it is on).
 * Hover and focus feedback stays as CSS transitions; anything that plays on its own, on load or with the scroll is here.
 */

/** The site's ease, --ease in the stylesheets: a quick start and a long, soft landing. */
export const EASE = cubicBezier(0.22, 1, 0.36, 1);
/** A firmer landing, for panels and rows that snap into place. */
export const SNAP = cubicBezier(0.2, 0.8, 0.2, 1);
/** A slow in and out, for things that breathe, sway or float. */
export const SWAY = "inOutSine";

export const REDUCED = "(prefers-reduced-motion: reduce)";
/**
 * Phones and touch tablets: small screens or no hover with a coarse pointer. Their processors are slow and Safari draws
 * SVG filters on the CPU, so there the scenes keep their entrances and taps but not the loops that run on their own.
 */
export const LIGHT = "(max-width: 760px), (hover: none) and (pointer: coarse)";

/** Whether this is a phone or touch tablet (LIGHT). Scopes are rebuilt when it changes. */
export const light = () => typeof window !== "undefined" && window.matchMedia(LIGHT).matches;

type Root = RefObject<HTMLElement | SVGElement | null>;
/** Builds the animations of a root. It may return a cleanup for what anime.js does not undo itself, such as listeners. */
export type Build = (scope: Scope, root: HTMLElement | SVGElement) => void | (() => void);

function run(root: Root, build: Build): (() => void) | undefined {
  const el = root.current;
  if (!el) return;
  const scope = createScope({ root: el, mediaQueries: { reduced: REDUCED, light: LIGHT } }).add((self) => {
    if (!self || self.matches.reduced) return;
    return build(self, el);
  });
  return () => scope.revert();
}

/** Runs `build` after paint, for motion that may start a frame late. */
export function useMotion(root: Root, build: Build, deps: DependencyList = []) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => run(root, build), deps);
}

/** Runs `build` before paint, for entrances whose first frame must not show the finished page. */
export function useMotionBeforePaint(root: Root, build: Build, deps: DependencyList = []) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => run(root, build), deps);
}

/** Anything that plays and pauses: an animation, a timeline, a timer, or a WAAPI animation. */
export interface Playable {
  pause(): unknown;
  resume(): unknown;
}

/**
 * Plays `loops` only while `target` is on screen, so scenes far down the page cost nothing until they are seen.
 * The loops are paused until then. Returns the observer, which the scope reverts with the rest.
 */
export function playInView(target: Element, loops: Playable[], onChange?: (seen: boolean) => void): ScrollObserver {
  for (const l of loops) l.pause();
  return onScroll({
    target: target as HTMLElement,
    onEnter: () => {
      // Something hidden with display: none has no box, and anime.js counts its empty rect at the top as on screen.
      if (!target.getClientRects().length) return;
      loops.forEach((l) => l.resume());
      onChange?.(true);
    },
    onLeave: () => {
      loops.forEach((l) => l.pause());
      onChange?.(false);
    },
  });
}

/**
 * Ties an animation to how far `target` has scrolled into view: the anime.js take on animation-timeline: view().
 * `enter` and `leave` are "<viewport edge> <target edge>": the default runs from the target's top meeting the bottom
 * of the screen until its bottom leaves the top. `smooth` eases the animation after the scroll instead of locking to it.
 */
export function scrub(target: Element, enter = "end start", leave = "start end", smooth = 0.25): ScrollObserver {
  return onScroll({ target: target as HTMLElement, enter, leave, sync: smooth });
}

/** The elements under root that match selector. */
export function all<T extends HTMLElement | SVGElement = HTMLElement>(root: ParentNode, selector: string): T[] {
  return Array.from(root.querySelectorAll(selector)) as T[];
}

/** A time from a data attribute in seconds, such as data-dl="-1.4", in milliseconds. */
export function ms(el: Element, name: string, fallback = 0): number {
  const raw = el.getAttribute(`data-${name}`);
  const v = raw === null ? NaN : Number(raw);
  return Number.isFinite(v) ? v * 1000 : fallback;
}

export { utils };
