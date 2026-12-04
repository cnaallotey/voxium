/*
 * The teams that use Voxium, on the home page under the languages. Only real teams that have agreed in writing to be
 * named go in CUSTOMERS. While it is empty the page asks for the first teams instead, and the made-up SAMPLES are drawn
 * in development only, marked as samples, so the row's design can be judged. They never reach the live site.
 */

import type { CSSProperties, ReactNode } from "react";
import { Icon } from "./marketing";
import { LEGAL } from "@/lib/legal";

/** logo: a path under public/, such as /customers/acme.svg. */
export type Customer = { name: string; logo: string; url?: string };

/** Real teams only, each with their written permission to be named. */
export const CUSTOMERS: Customer[] = [];

/* Invented names and marks, for looking at the design locally. */
type Sample = { name: string; mark: ReactNode; style?: CSSProperties };
const SAMPLES: Sample[] = [
  { name: "Fernbank", mark: <circle cx="12" cy="12" r="9" />, style: { fontWeight: 600, letterSpacing: "-0.04em" } },
  {
    name: "QUILLWORKS",
    mark: (
      <>
        <rect x="3" y="4" width="6" height="16" rx="1" />
        <rect x="12" y="8" width="6" height="12" rx="1" />
      </>
    ),
    style: { fontWeight: 700, fontSize: "0.78em", letterSpacing: "0.14em" },
  },
  {
    name: "orbital",
    mark: <path d="M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20Zm0 6a4 4 0 1 1 0 8a4 4 0 1 1 0-8Z" fillRule="evenodd" />,
    style: { fontWeight: 500, letterSpacing: "-0.03em" },
  },
  { name: "Tessellate", mark: <path d="M12 2l9 5v10l-9 5l-9-5V7Z" />, style: { fontWeight: 400, fontStyle: "italic", letterSpacing: "-0.02em" } },
  { name: "Northmoor", mark: <path d="M12 3l9 18H3Z" />, style: { fontWeight: 650, letterSpacing: "-0.05em" } },
  { name: "Lumen & Co", mark: <path d="M12 2l10 10l-10 10L2 12Z" />, style: { fontWeight: 500, letterSpacing: "0.01em" } },
];

function Row({ children, sample }: { children: ReactNode; sample?: boolean }) {
  return (
    <div className={`mk-customers${sample ? " sample" : ""}`}>
      <p className="mk-logos-label">
        <span className="line" aria-hidden="true" />
        In the workflow at
        <span className="line" aria-hidden="true" />
        {sample && <span className="mk-customers-tag">Sample logos, shown in development only</span>}
      </p>
      <ul className="mk-customer-row">{children}</ul>
    </div>
  );
}

function Partners() {
  const subject = encodeURIComponent("Trying Voxium with our team");
  return (
    <div className="mk-partners">
      <p className="mk-logos-label">
        <span className="line" aria-hidden="true" />
        First teams
        <span className="line" aria-hidden="true" />
      </p>
      <div className="mk-partners-body">
        <h3>Your team could be the first logo here.</h3>
        <p>We are looking for the first teams to run Voxium on a real codebase and tell us what works and what does not. Tell us about yours.</p>
        <a className="mk-btn mk-btn-light" href={`mailto:${LEGAL.salesEmail}?subject=${subject}`}>
          Talk to us
          <Icon name="arrow" size={18} />
        </a>
      </div>
    </div>
  );
}

export function CustomerStrip() {
  if (CUSTOMERS.length > 0) {
    return (
      <div className="mk-wrap">
        <Row>
          {CUSTOMERS.map((c) => {
            const logo = <img src={c.logo} alt={c.name} height={28} />;
            return <li key={c.name}>{c.url ? <a href={c.url}>{logo}</a> : logo}</li>;
          })}
        </Row>
      </div>
    );
  }
  return (
    <div className="mk-wrap">
      {process.env.NODE_ENV === "development" && (
        <Row sample>
          {SAMPLES.map((s) => (
            <li key={s.name} className="mk-customer-sample" style={s.style}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                {s.mark}
              </svg>
              {s.name}
            </li>
          ))}
        </Row>
      )}
      <Partners />
    </div>
  );
}
