import { DocsShell } from "@/components/docs-shell";
import { GUIDES, GUIDE_GROUPS } from "@/components/docs";
import { Icon } from "@/components/marketing";

// The header shows who is signed in, so every page is rendered for its request.
import { pageMeta } from "@/lib/seo";
export const dynamic = "force-dynamic";

export const metadata = pageMeta({ title: "Docs", description: "Guides to setting up Voxium, writing architecture rules and changing them on the map, API contracts, pull requests, owners, paying down debt with AI, coding agents and MCP, the Coding agents report, the VS Code extension, the JetBrains plugin, GitLab, Bitbucket, Jira and Linear, Svelte, Astro and Nuxt, Python, Go, Java and Kotlin, C#, PHP, Rust, Ruby, Swift, Dart, the health score, asking about the architecture, single sign-on, webhooks and the API, the CLI and CI.", path: "/docs", image: "docs" });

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
