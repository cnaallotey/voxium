"use client";

import { useState } from "react";

type Theme = "system" | "light" | "dark";

const COOKIE = "voxium_theme";
const OPTIONS: Array<[Theme, string]> = [
  ["system", "Use the device's setting"],
  ["light", "Light"],
  ["dark", "Dark"],
];

function Glyph({ theme }: { theme: Theme }) {
  const common = { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  if (theme === "light")
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </svg>
    );
  if (theme === "dark")
    return (
      <svg {...common}>
        <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
      </svg>
    );
  return (
    <svg {...common}>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </svg>
  );
}

/**
 * Light, dark or the device's setting. The choice is a cookie the server reads, so the next page renders in it; this
 * page changes at once through the attribute on <html>.
 */
export function ThemeSwitch({ initial, className = "" }: { initial: Theme; className?: string }) {
  const [theme, setTheme] = useState<Theme>(initial);
  const pick = (next: Theme) => {
    setTheme(next);
    const secure = location.protocol === "https:" ? "; Secure" : "";
    document.cookie = next === "system" ? `${COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}` : `${COOKIE}=${next}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
    if (next === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = next;
  };
  return (
    <div className={`theme-switch ${className}`} role="radiogroup" aria-label="Colour theme">
      {OPTIONS.map(([t, label]) => (
        <button key={t} type="button" role="radio" aria-checked={theme === t} aria-label={label} title={label} onClick={() => pick(t)}>
          <Glyph theme={t} />
        </button>
      ))}
    </div>
  );
}
