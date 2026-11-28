import type { ReactNode } from "react";
import { GUIDES, GUIDE_GROUPS } from "./docs";

/** The docs: the guides by group at the side, the page beside them. No script: the side list is a plain nav. */
export function DocsShell({ current, children }: { current?: string; children: ReactNode }) {
  return (
    <div className="mk-docs">
      <nav className="doc-side" aria-label="Guides">
        <a href="/docs" className={`doc-side-home${current ? "" : " on"}`} aria-current={current ? undefined : "page"}>
          Docs
        </a>
        {GUIDE_GROUPS.map((group) => (
          <div key={group} className="doc-side-group">
            <p>{group}</p>
            <ul>
              {GUIDES.filter((g) => g.group === group).map((g) => (
                <li key={g.slug}>
                  <a href={`/docs/${g.slug}`} className={g.slug === current ? "on" : undefined} aria-current={g.slug === current ? "page" : undefined}>
                    {g.title}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div className="doc-main">{children}</div>
    </div>
  );
}
