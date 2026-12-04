"use client";

import { useEffect, useRef, type ReactNode } from "react";

/*
 * The menu on small screens: a disclosure, so it opens and closes without script. With script it also closes on Escape
 * (handing focus back to the button) and when a link is followed, which matters for links to a place on the same page.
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
