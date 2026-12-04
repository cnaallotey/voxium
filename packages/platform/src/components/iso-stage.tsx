"use client";

import { useEffect, useRef, type ReactNode } from "react";

/*
 * The SVG an isometric scene is drawn in (iso.tsx). The first time it is seen its blocks drop into place, and its
 * packets only run while it is on screen (iso.css). Only once script runs, so a page without it shows the scene whole.
 */
export function IsoStage({ viewBox, label, className, children }: { viewBox: string; label?: string; className?: string; children: ReactNode }) {
  const ref = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const svg = ref.current;
    if (!svg) return;
    svg.classList.add("armed");
    const view = new IntersectionObserver(
      ([e]) => {
        svg.classList.toggle("on", e.isIntersecting);
        if (e.isIntersecting) svg.classList.add("in");
      },
      { threshold: 0.3 },
    );
    view.observe(svg);
    return () => view.disconnect();
  }, []);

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
