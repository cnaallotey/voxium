"use client";

import { useEffect, useRef } from "react";
import { ShaderCanvas } from "./shader-canvas";

const LAYERS = ["ui", "services", "domain", "data"];

/**
 * The moving side of the sign-in pages: the site's WebGL shader, with a stack of architecture layers in 3D in front of
 * it. The stack turns slowly and leans towards the pointer; a signal falls through it, layer by layer, as imports may.
 * CSS 3D only, driven by two custom properties, so it costs little; with reduced motion it holds still.
 */
export function AuthScene() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const at = { x: 0, y: 0, tx: 0, ty: 0 };
    let raf = 0;
    const onMove = (e: PointerEvent) => {
      at.tx = e.clientX / window.innerWidth - 0.5;
      at.ty = e.clientY / window.innerHeight - 0.5;
    };
    const tick = () => {
      at.x += (at.tx - at.x) * 0.06;
      at.y += (at.ty - at.y) * 0.06;
      el.style.setProperty("--px", at.x.toFixed(4));
      el.style.setProperty("--py", at.y.toFixed(4));
      raf = requestAnimationFrame(tick);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", onMove);
    };
  }, []);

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
