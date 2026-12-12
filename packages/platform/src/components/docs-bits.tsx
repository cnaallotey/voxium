import type { ReactNode } from "react";

/** A block of code in a guide, with an optional caption. */
export function Code({ children, label }: { children: string; label?: string }) {
  return (
    <figure className="doc-code">
      {label && <figcaption>{label}</figcaption>}
      <pre>
        <code>{children}</code>
      </pre>
    </figure>
  );
}

/** A note beside the text of a guide. */
export function Note({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "warn" }) {
  return (
    <aside className={`doc-note ${tone}`} role="note">
      {children}
    </aside>
  );
}
