"use client";

import { animate, createTimeline, onScroll, spring, utils, type Timeline } from "animejs";
import { useRef, type ReactNode } from "react";
import { all, playInView, useMotion, type Playable } from "@/lib/motion";

/** A custom property of an element in seconds, such as --dur: 2.8s, in milliseconds. */
const msOf = (el: Element, name: string, fallback: number) => {
  const v = parseFloat(getComputedStyle(el).getPropertyValue(name));
  return Number.isFinite(v) ? v * 1000 : fallback;
};

/*
 * The SVG an isometric scene is drawn in (iso.tsx), with its motion on anime.js. The first time it is seen its blocks
 * drop into place on a spring, one after another, and the wires and labels fade in after them. Packets run along the
 * wires only while it is on screen: a packet that breaks a rule hits a wall, which flashes, and an odd block wobbles.
 * With reduced motion, or before script runs, the scene shows whole and still.
 */
export function IsoStage({ viewBox, label, className, children }: { viewBox: string; label?: string; className?: string; children: ReactNode }) {
  const ref = useRef<SVGSVGElement>(null);

  useMotion(ref, (_scope, root) => {
    const svg = root as SVGSVGElement;
    const blocks = all<SVGElement>(svg, ".iso-block");
    const late = all<SVGElement>(svg, ".iso-wires, .iso-tag");
    const order = (el: Element) => Number(getComputedStyle(el).getPropertyValue("--i")) || 0;

    const drop: Timeline = createTimeline({ autoplay: onScroll({ target: svg as unknown as HTMLElement, enter: "end 30%", repeat: false }) });
    if (blocks.length) {
      utils.set(blocks, { opacity: 0, y: -34 });
      drop
        .add(blocks, { y: 0, ease: spring({ bounce: 0.45, duration: 750 }), delay: (el: unknown) => order(el as Element) * 110 }, 0)
        .add(blocks, { opacity: 1, duration: 300, ease: "linear", delay: (el: unknown) => order(el as Element) * 110 }, 0);
    }
    if (late.length) {
      utils.set(late, { opacity: 0 });
      drop.add(late, { opacity: 1, duration: 500, ease: "outQuad" }, 550);
    }

    const loops: Playable[] = [];
    // A packet is a short dash (pathLength 100) run along its wire.
    for (const p of all<SVGPathElement>(svg, ".iso-pkt:not(.bad)")) {
      loops.push(animate(p, { strokeDashoffset: [3, -97], duration: msOf(p, "--dur", 2800), delay: msOf(p, "--delay", 0), ease: "linear", loop: true }));
    }
    // One that breaks a rule stops at the wall, which flashes as it lands.
    for (const p of all<SVGPathElement>(svg, ".iso-pkt.bad")) {
      const dur = msOf(p, "--dur", 2800);
      const delay = msOf(p, "--delay", 0);
      loops.push(
        animate(p, {
          keyframes: { "0%": { strokeDashoffset: 3, opacity: 1 }, "55%": { strokeDashoffset: -97, opacity: 1 }, "70%": { opacity: 0 }, "100%": { opacity: 0 } },
          duration: dur,
          delay,
          ease: "linear",
          loop: true,
        }),
      );
      const wall = p.parentElement?.querySelector(".iso-wall");
      if (wall) {
        loops.push(
          animate(wall, {
            keyframes: { "0%": { scale: 1, filter: "brightness(1) saturate(1)" }, "52%": { scale: 1 }, "57%": { scale: 1.14, filter: "brightness(1.18) saturate(1.2)", ease: "outQuad" }, "80%": { scale: 1, filter: "brightness(1) saturate(1)", ease: "outElastic(1, .5)" }, "100%": { scale: 1 } },
            duration: dur,
            delay,
            ease: "linear",
            loop: true,
          }),
        );
      }
    }
    // The block that does not fit wobbles now and then.
    const odd = all<SVGElement>(svg, ".iso-odd");
    if (odd.length) {
      loops.push(animate(odd, { rotate: [{ to: 0, duration: 2240 }, { to: -2.5, duration: 190 }, { to: 2.5, duration: 190 }, { to: -1.5, duration: 190 }, { to: 0, duration: 390 }], delay: 600, ease: "inOutSine", loop: true }));
    }
    playInView(svg, loops);
  });

  return (
    <svg
      ref={ref}
      className={`iso${className ? ` ${className}` : ""}`}
      viewBox={viewBox}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {children}
    </svg>
  );
}
