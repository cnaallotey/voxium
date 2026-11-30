import type { ReactNode } from "react";

/** A number with a plain label and a short hint under it, for the organization and GitLab pages. */
export function HintStat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "ok" | "bad" }) {
  return (
    <div className={`stat${tone ? ` ${tone}` : ""}`}>
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {hint && (
        <div className="muted small" style={{ marginTop: 8 }}>
          {hint}
        </div>
      )}
    </div>
  );
}
