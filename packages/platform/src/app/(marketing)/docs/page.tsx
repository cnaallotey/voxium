import { DocsShell } from "@/components/docs-shell";
import { GUIDES, GUIDE_GROUPS } from "@/components/docs";
import { Icon } from "@/components/marketing";

// The header shows who is signed in, so every page is rendered for its request.
export const dynamic = "force-dynamic";

export const metadata = { title: "Docs · Voxium", description: "Guides to setting up Voxium, writing rules, coding agents, pull requests, Python and CI." };

export default function Docs() {
  return (
    <DocsShell>
      <header className="doc-head">
        <p className="doc-crumbs">Docs</p>
        <h1>Voxium docs</h1>
        <p className="lead">
          Set up the rules once, give them to every developer and coding agent, and check every pull request against them. Start with{" "}
          <a href="/docs/getting-started">Getting started</a>.
        </p>
      </header>
      {GUIDE_GROUPS.map((group) => (
        <section key={group} className="doc-group" aria-labelledby={`g-${group}`}>
          <h2 id={`g-${group}`}>{group}</h2>
          <div className="doc-cards">
            {GUIDES.filter((g) => g.group === group).map((g) => (
              <a key={g.slug} href={`/docs/${g.slug}`} className="doc-card">
                <span className="ic">
                  <Icon name={g.icon} size={20} />
                </span>
                <h3>{g.title}</h3>
                <p>{g.summary}</p>
              </a>
            ))}
          </div>
        </section>
      ))}
    </DocsShell>
  );
}
