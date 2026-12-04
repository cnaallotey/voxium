"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** The width the dashboard is laid out at on the monitor's screen. Narrower screens show it scaled down. */
const DESIGN = 900;

/*
 * The glass of the desktop (desktop.tsx). On a screen narrower than the dashboard's own width it keeps the wide layout
 * (sidebar, four cards, two columns) and scales it down to fit, like a real monitor seen from further away, instead of
 * folding it into a phone layout (desktop.css, .dk-screen.fit).
 */
export function DesktopScreen({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const w = el.clientWidth;
      const small = w > 0 && w < DESIGN;
      el.classList.toggle("fit", small);
      el.style.setProperty("--dk-s", small ? (w / DESIGN).toFixed(4) : "1");
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  return (
    <div ref={ref} className="dk-screen" style={{ ["--dk-w" as string]: `${DESIGN}px` }}>
      {children}
    </div>
  );
}
