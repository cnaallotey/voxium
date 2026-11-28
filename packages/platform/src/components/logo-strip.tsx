import { BrandLogo, WORKS_WITH } from "./brands";

/**
 * The tools Voxium works with, as logos that drift sideways and light up on hover, then a beam of light that runs down
 * into the product picture. Screen readers get the list once, as text.
 */
export function LogoStrip() {
  const items = (copy: number) =>
    WORKS_WITH.map((w, i) => (
      <li key={`${copy}-${w.brand}`} className="mk-logo-chip" style={{ ["--brand" as string]: w.color, ["--i" as string]: i }}>
        <span className="mk-logo-mark">
          <BrandLogo brand={w.brand} size={20} />
        </span>
        <span className="mk-logo-name">{w.name}</span>
      </li>
    ));
  return (
    <div className="mk-logos">
      <p className="mk-logos-label">
        <span className="line" aria-hidden="true" />
        Works with the agents your team already uses
        <span className="line" aria-hidden="true" />
      </p>
      <p className="mk-visually-hidden">
        Works with {WORKS_WITH.map((w) => w.name).join(", ")}, and any agent that reads AGENTS.md or speaks MCP.
      </p>
      <div className="mk-marquee" aria-hidden="true">
        <ul className="mk-marquee-track">
          {items(0)}
          {items(1)}
        </ul>
      </div>
      <div className="mk-beam" aria-hidden="true">
        <i />
      </div>
    </div>
  );
}
