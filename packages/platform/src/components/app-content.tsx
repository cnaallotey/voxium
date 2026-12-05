"use client";

import { animate, stagger } from "animejs";
import { usePathname } from "next/navigation";
import { useRef, type ReactNode } from "react";
import { EASE, all, useMotionBeforePaint } from "@/lib/motion";

/*
 * The content of an app page. On each page it rises into place, and the repository cards of the dashboard follow it in
 * one after another (anime.js). Once they land the inline styles are taken off again, so hover lifts and fixed
 * dialogs inside behave as the stylesheet says.
 */
export function AppContent({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const path = usePathname();

  useMotionBeforePaint(
    ref,
    (_scope, root) => {
      const land = { opacity: [0, 1], y: [12, 0], duration: 600, ease: EASE, onComplete: (a: { revert: () => unknown }) => a.revert() };
      animate(root, land);
      const cards = all(root, ".dash-repo");
      if (cards.length) animate(cards, { ...land, delay: stagger(50, { start: 120 }) });
    },
    [path],
  );

  return (
    <div ref={ref} className="app-content">
      {children}
    </div>
  );
}
