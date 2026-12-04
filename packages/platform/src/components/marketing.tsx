import type { ReactNode } from "react";
import { Mark } from "./mark";
import { FeltBuddy, FeltScene } from "./felt";
import { MkMenu } from "./mk-menu";
import { DotWordmark } from "./dot-art";
import { ThemeSwitch } from "./theme-switch";
import type { Theme } from "@/lib/theme";

/** Stroke icons on a 24 grid, drawn for Voxium. */
const ICONS = {
  arrow: "M5 12h14M13 6l6 6-6 6",
  arrowUpRight: "M7 17L17 7M8 7h9v9",
  check: "M5 12.5l4.5 4.5L19 7.5",
  x: "M6 6l12 12M18 6L6 18",
  branch: "M6 3v12M18 9a3 3 0 1 0 0-.01M6 21a3 3 0 1 0 0-.01M18 9c0 6-12 3-12 9",
  terminal: "M4 5h16v14H4zM8 10l3 2-3 2M13 15h3",
  shield: "M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z M9 12l2 2 4-4",
  layers: "M12 3l9 5-9 5-9-5zM3 13l9 5 9-5M3 17.5l9 5 9-5",
  file: "M6 3h8l4 4v14H6zM14 3v4h4M9 13h6M9 17h6",
  bot: "M7 8h10a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-6a3 3 0 0 1 3-3zM12 4v4M9 14h.01M15 14h.01",
  cycle: "M20 12a8 8 0 0 1-14 5.3M4 12a8 8 0 0 1 14-5.3M18 3v4h-4M6 21v-4h4",
  lock: "M6 11h12v10H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  eye: "M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  package: "M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9",
  chart: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  spark: "M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6",
  menu: "M4 8h16M4 16h16",
  plus: "M12 5v14M5 12h14",
  github:
    "M12 2.5a9.5 9.5 0 0 0-3 18.5c.5.1.6-.2.6-.5v-1.7c-2.6.6-3.2-1.2-3.2-1.2-.4-1.1-1-1.4-1-1.4-.9-.6 0-.6 0-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1.1 2.9.8.1-.6.3-1.1.6-1.3-2.1-.2-4.3-1-4.3-4.7 0-1 .4-1.9 1-2.6-.1-.2-.4-1.2.1-2.5 0 0 .8-.3 2.6 1a9 9 0 0 1 4.7 0c1.8-1.3 2.6-1 2.6-1 .5 1.3.2 2.3.1 2.5.6.7 1 1.6 1 2.6 0 3.7-2.2 4.5-4.3 4.7.3.3.6.8.6 1.6v2.4c0 .3.2.6.7.5A9.5 9.5 0 0 0 12 2.5z",
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 20, className }: { name: IconName; size?: number; className?: string }) {
  const filled = name === "github";
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke={filled ? "none" : "currentColor"}
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={ICONS[name]} />
    </svg>
  );
}

const LINKS: Array<[string, string]> = [
  ["Platform", "/#platform"],
  ["How it works", "/how-it-works"],
  ["Agents", "/agents"],
  ["Security", "/security"],
  ["Docs", "/docs"],
  ["Pricing", "/pricing"],
  ["FAQ", "/#faq"],
];

/** A floating pill. On small screens the links open from a disclosure into a full-screen sheet, so the menu works without script. */
export function MkNav({ signedIn }: { signedIn: boolean }) {
  const cta = signedIn ? (
    <a className="mk-btn mk-btn-light mk-btn-sm" href="/dashboard">
      Dashboard <Icon name="arrowUpRight" size={14} />
    </a>
  ) : (
    <a className="mk-btn mk-btn-light mk-btn-sm" href="/signin">
      Sign in <Icon name="arrowUpRight" size={14} />
    </a>
  );
  return (
    <header className="mk-nav-wrap">
      <nav className="mk-nav" aria-label="Main">
        <a href="/" className="mk-logo" aria-label="Voxium home">
          <Mark size={20} />
          <span>Voxium</span>
          <sup>®</sup>
        </a>
        <ul className="mk-nav-links">
          {LINKS.map(([label, href]) => (
            <li key={href}>
              <a href={href}>{label}</a>
            </li>
          ))}
        </ul>
        <div className="mk-nav-cta">{cta}</div>
        <MkMenu icon={<Icon name="menu" size={20} />} closeIcon={<Icon name="x" size={20} />}>
          <div className="mk-menu-panel">
            <ol className="mk-menu-links">
              {LINKS.map(([label, href], i) => (
                <li key={href} style={{ ["--i" as string]: i }}>
                  <a href={href}>
                    <span className="n">{String(i + 1).padStart(2, "0")}</span>
                    <span className="t">{label}</span>
                    <Icon name="arrow" size={22} />
                  </a>
                </li>
              ))}
            </ol>
            <div className="mk-menu-foot">
              <FeltBuddy name="menu" cast="vox" className="mk-menu-buddy" />
              {cta}
            </div>
          </div>
        </MkMenu>
      </nav>
    </header>
  );
}

/** "■ [01] The platform": a square in the signal colour, the number in brackets, then small spaced capitals. */
export function Eyebrow({ n, children, center }: { n?: string; children: ReactNode; center?: boolean }) {
  return (
    <p className={`mk-eyebrow${center ? " center" : ""}`}>
      <i className="sq" aria-hidden="true" />
      {n && <span className="n">[{n}]</span>}
      {children}
    </p>
  );
}

/** The heading of a section: eyebrow and a large title on the left, the line about it and any actions on the right. */
export function SectionHead({
  n,
  label,
  title,
  sub,
  center,
  children,
}: {
  n?: string;
  label: string;
  title: ReactNode;
  sub?: ReactNode;
  center?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={`mk-head${center ? " center" : ""}`} data-reveal>
      <div className="mk-head-main">
        <Eyebrow n={n}>{label}</Eyebrow>
        <h2>{title}</h2>
      </div>
      {(sub || children) && (
        <div className="mk-head-side">
          {sub && <p className="mk-sub">{sub}</p>}
          {children}
        </div>
      )}
    </div>
  );
}

/** The top of an inner marketing page: the title set large on the left. */
export function PageHero({ label, title, sub, scene, children }: { label: string; title: ReactNode; sub: ReactNode; scene?: ReactNode; children?: ReactNode }) {
  return (
    <section className="mk-page-hero">
      <div className="mk-wrap">
        <Eyebrow>{label}</Eyebrow>
        <h1>{title}</h1>
        <div className="mk-page-hero-side">
          <p className="mk-sub">{sub}</p>
          {children}
        </div>
      </div>
      {scene}
    </section>
  );
}

/** Sign in, or open the dashboard for someone who already has. */
export function PrimaryCta({ signedIn, label = "Get started free" }: { signedIn?: boolean; label?: string }) {
  return signedIn ? (
    <a className="mk-btn mk-btn-light" href="/dashboard">
      Open dashboard
      <Icon name="arrow" size={18} />
    </a>
  ) : (
    <a className="mk-btn mk-btn-light" href="/signup">
      {label}
      <Icon name="arrow" size={18} />
    </a>
  );
}

/** The closing call to action of a page. */
export function CtaBand({
  eyebrow = "Less drift. More shipping.",
  title = "Your architecture. Already enforced.",
  sub = "Create an account, connect GitHub or GitLab, and review what Voxium infers. Nothing is written until you open the setup pull request.",
  signedIn,
  jungle,
}: {
  eyebrow?: string;
  title?: ReactNode;
  sub?: ReactNode;
  signedIn?: boolean;
  /** The cast stands in the jungle (the home page) instead of on the plain branch. */
  jungle?: boolean;
}) {
  return (
    <section className="mk-section mk-close">
      <div className="mk-wrap">
        <div className="mk-close-grid" data-reveal>
          <div>
            <Eyebrow>{eyebrow}</Eyebrow>
            <h2>{title}</h2>
          </div>
          <div className="mk-close-side">
            <p className="mk-sub">{sub}</p>
            <div className="mk-actions">
              <PrimaryCta signedIn={signedIn} />
              <a className="mk-btn mk-btn-ghost" href="/how-it-works">
                How it works
              </a>
            </div>
          </div>
        </div>
      </div>
      <FeltScene name="close" set={jungle ? "jungle" : "branch"} cast={["note", "loop", "vox", "bit", "tag"]} className="mk-close-scene" />
    </section>
  );
}

/** A question and its answer, opened in place. */
export function Faq({ items }: { items: Array<[string, ReactNode]> }) {
  return (
    <div className="mk-faq">
      {items.map(([q, a]) => (
        <details key={q}>
          <summary>
            <span>{q}</span>
            <i aria-hidden="true">
              <Icon name="plus" size={18} />
            </i>
          </summary>
          <div className="mk-faq-a">{a}</div>
        </details>
      ))}
    </div>
  );
}

const FOOT: Array<[string, Array<[string, string]>]> = [
  [
    "Product",
    [
      ["Platform", "/#platform"],
      ["How it works", "/how-it-works"],
      ["For agents", "/agents"],
      ["Docs", "/docs"],
      ["Pricing", "/pricing"],
    ],
  ],
  [
    "Trust",
    [
      ["Security", "/security"],
      ["Privacy Policy", "/legal/privacy"],
      ["Cookies", "/legal/cookies"],
      ["Terms of Service", "/legal/terms"],
    ],
  ],
];

/** The footer, with the theme switch: `theme` is the choice saved in the cookie, so the switch renders it set. */
export function MkFooter({ theme = "system" }: { theme?: Theme }) {
  return (
    <footer className="mk-footer">
      <div className="mk-wrap">
        <div className="mk-footer-top">
          <div className="mk-footer-brand">
            <a href="/" className="mk-logo">
              <Mark size={20} />
              <span>Voxium</span>
              <sup>®</sup>
            </a>
            <p>Architecture guardrails for teams that ship with coding agents.</p>
          </div>
          {FOOT.map(([title, links]) => (
            <div key={title} className="mk-footer-col">
              <h3>{title}</h3>
              <ul>
                {links.map(([label, href]) => (
                  <li key={href}>
                    <a href={href}>{label}</a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div className="mk-footer-cli">
            <h3>Works offline</h3>
            <p>The rules live in your repository, so the CLI keeps checking them in CI or before a commit, without our servers.</p>
            <code>
              <span aria-hidden="true">$ </span>voxium check --staged
            </code>
          </div>
        </div>
        <DotWordmark className="mk-dotmark" />
        <div className="mk-footer-bottom">
          <span>© 2026 Voxium</span>
          <div className="mk-footer-end">
            <span>Architecture, kept on purpose.</span>
            <ThemeSwitch initial={theme} />
          </div>
        </div>
      </div>
    </footer>
  );
}
