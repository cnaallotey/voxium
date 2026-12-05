"use client";

import { animate, stagger } from "animejs";
import { useEffect, useRef, type ReactNode } from "react";
import { SNAP, all, useMotion } from "@/lib/motion";

/*
 * The menu on small screens: a disclosure, so it opens and closes without script. With script it also closes on Escape
 * (handing focus back to the button) and when a link is followed, which matters for links to a place on the same page.
 * As it opens, the sheet wipes down from the bar and its links rise into place one after another (anime.js).
 */
export function MkMenu({ icon, closeIcon, children }: { icon: ReactNode; closeIcon: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const close = () => {
      menu.open = false;
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !menu.open) return;
      close();
      menu.querySelector("summary")?.focus();
    };
    const click = (e: MouseEvent) => {
      if ((e.target as Element).closest("a")) close();
    };
    document.addEventListener("keydown", key);
    menu.addEventListener("click", click);
    return () => {
      document.removeEventListener("keydown", key);
      menu.removeEventListener("click", click);
    };
  }, []);

  useMotion(ref, (_scope, root) => {
    const menu = root as HTMLDetailsElement;
    const summary = menu.querySelector("summary");
    const opening = () => {
      if (menu.open) return;
      const panel = menu.querySelector(".mk-menu-panel");
      if (panel) animate(panel, { clipPath: ["inset(0% 0% 100% 0%)", "inset(0% 0% 0% 0%)"], duration: 450, ease: SNAP });
      animate(all(menu, ".mk-menu-links li"), { opacity: [0, 1], y: [18, 0], duration: 500, delay: stagger(45, { start: 90 }), ease: SNAP });
    };
    summary?.addEventListener("click", opening);
    return () => summary?.removeEventListener("click", opening);
  });

  return (
    <details ref={ref} className="mk-menu">
      <summary aria-label="Menu">
        <span className="mk-menu-open">{icon}</span>
        <span className="mk-menu-close">{closeIcon}</span>
      </summary>
      {children}
    </details>
  );
}
