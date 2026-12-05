"use client";

import { animate, createAnimatable, stagger, waapi } from "animejs";
import { useRef } from "react";
import { SWAY, all, useMotion } from "@/lib/motion";
import { ShaderCanvas } from "./shader-canvas";

const LAYERS = ["ui", "services", "domain", "data"];

/**
 * The moving side of the sign-in pages: the site's WebGL shader, with a stack of architecture layers in 3D in front of
 * it. The stack turns slowly and leans towards the pointer; a signal falls through it, layer by layer, as imports may.
 * CSS 3D driven by anime.js through a few custom properties, so it costs little; with reduced motion it holds still.
 */
export function AuthScene() {
  const ref = useRef<HTMLDivElement>(null);

  useMotion(ref, (_scope, root) => {
    const el = root as HTMLDivElement;
    const stack = el.querySelector<HTMLElement>(".mk-auth-stack");
    if (!stack) return;
    // The lean follows the pointer with a soft lag; anime.js keeps easing towards where it last was.
    const lean = createAnimatable(el, { "--px": 0, "--py": 0, duration: 900, ease: "out(3)" });
    const onMove = (e: PointerEvent) => {
      lean["--px"](e.clientX / window.innerWidth - 0.5);
      lean["--py"](e.clientY / window.innerHeight - 0.5);
    };
    window.addEventListener("pointermove", onMove, { passive: true });

    animate(stack, { "--sway": ["0deg", "9deg"], duration: 8000, ease: SWAY, loop: true, alternate: true });
    const slabs = all(el, ".mk-auth-slab");
    waapi.animate(slabs, { translate: ["0 0 0", "0 0 10px", "0 0 0"], duration: 7000, delay: stagger(-1100), ease: SWAY, loop: true });
    // The signal: each dot glows in turn, top to bottom, then fades slowly.
    animate(all(el, ".mk-auth-dot"), {
      "--glow": [{ to: 1, duration: 380, ease: "outQuad" }, { to: 0, duration: 1860, ease: "inOutSine" }, { to: 0, duration: 960 }],
      delay: stagger(450),
      loop: true,
    });
    return () => window.removeEventListener("pointermove", onMove);
  });

  return (
    <div className="mk-auth-scene" ref={ref} aria-hidden="true">
      <ShaderCanvas scene="aurora" />
      <div className="mk-auth-stage">
        <div className="mk-auth-stack">
          {LAYERS.map((name, i) => (
            <div key={name} className="mk-auth-slab" style={{ ["--i" as string]: i }}>
              <span>{name}</span>
              <i className="mk-auth-dot" />
            </div>
          ))}
        </div>
      </div>
      <div className="mk-auth-quote">
        <p>Agents write the code.</p>
        <p>Voxium keeps it in shape.</p>
      </div>
    </div>
  );
}
