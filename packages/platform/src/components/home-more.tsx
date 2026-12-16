import { FeltScene } from "./felt";
import { ApprovalCard, RulePanel } from "./product-snips";
import { Eyebrow, SectionHead } from "./marketing";

/*
 * More of the home page: the shapes of system Voxium is built for, what it reads, and the rule it is built on. Every
 * number is a fact about the product, not a result we claim for a customer.
 */

const CASES: Array<{
  motif: "layers" | "contract" | "tables" | "domains";
  kind: string;
  title: string;
  figure: string;
  figureText: string;
  tags: string[];
  href: string;
}> = [
  {
    motif: "layers",
    kind: "Modular monolith",
    title: "Keep a growing codebase in the layers you agreed on",
    figure: "16",
    figureText: "languages and frameworks, read with a real parser",
    tags: ["Layers", "Cycles", "Public API"],
    href: "/how-it-works",
  },
  {
    motif: "contract",
    kind: "Service APIs",
    title: "Stop the change that breaks another team's call",
    figure: "3",
    figureText: "contract formats: OpenAPI, protobuf, JSON Schema",
    tags: ["Contracts", "Approvals"],
    href: "/docs",
  },
  {
    motif: "tables",
    kind: "Shared data",
    title: "Give every table, topic and bucket one owner",
    figure: "1",
    figureText: "owning service, and the rest may only read",
    tags: ["Data ownership", "Migrations", "ORMs"],
    href: "/docs",
  },
  {
    motif: "domains",
    kind: "Business domains",
    title: "Let domains talk only over the channels you allow",
    figure: "3",
    figureText: "channels to choose from: HTTP, gRPC, events",
    tags: ["Communication rules", "System map"],
    href: "/docs",
  },
];

/** The kinds of system Voxium is built for, as tiles with the rule results Voxium shows for each and one fact. */
export function UseCases({ n }: { n: string }) {
  return (
    <section className="mk-section" id="use-cases">
      <div className="mk-wrap">
        <SectionHead
          n={n}
          label="Built for your shape of system"
          title={
            <>
              One codebase or fifty services.
              <br />
              The same guardrails.
            </>
          }
          sub="Start with layers in one repository. Add contracts, data ownership and rules between domains as your system grows, from the same file."
        />
        <div className="mk-cases">
          {CASES.map((c, i) => (
            <a key={c.kind} className={`mk-case${i % 2 ? " low" : ""}`} href={c.href} data-reveal>
              <div className="mk-case-art">
                <span className="mk-case-n">{String(i + 1).padStart(2, "0")}</span>
                <RulePanel kind={c.motif} />
              </div>
              <div className="mk-case-meta">
                <p className="mk-case-kind">{c.kind}</p>
                <div className="mk-case-row">
                  <h3>{c.title}</h3>
                  <p className="mk-case-figure">
                    <strong>{c.figure}</strong>
                    <span>{c.figureText}</span>
                  </p>
                </div>
                <ul className="mk-tags">
                  {c.tags.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              </div>
            </a>
          ))}
        </div>
      </div>
    </section>
  );
}

const COVERAGE: Array<[string, string, string[]]> = [
  ["01", "Languages", ["TypeScript", "JavaScript", "React", "Vue", "Nuxt", "Svelte", "Astro", "Python", "Go", "Java", "Kotlin", "C#", "PHP", "Rust", "Ruby", "Swift", "Dart"]],
  ["02", "Agents", ["Claude Code", "Cursor", "Copilot", "Codex", "AGENTS.md", "Any MCP client"]],
  ["03", "Contracts and data", ["OpenAPI", "protobuf", "JSON Schema", "SQL", "Prisma", "Drizzle", "SQLAlchemy", "GORM"]],
  ["04", "Where it runs", ["GitHub", "GitLab.com", "Your own GitLab", "Bitbucket Cloud", "CI", "Pre-commit", "VS Code", "JetBrains IDEs", "Offline CLI"]],
];

/** What Voxium reads and where it runs, as four columns of tags between hairlines. */
export function Coverage({ n }: { n: string }) {
  return (
    <section className="mk-section" id="coverage">
      <div className="mk-wrap">
        <SectionHead
          n={n}
          label="Reads your stack"
          title="Everything it takes to keep a design in place."
          sub="Imports are read with a parser or tokenizer, never a regular expression, so a comment or a string cannot hide one. Code that cannot be read fails the check instead of passing."
        />
        <div className="mk-cover" data-reveal>
          {COVERAGE.map(([num, title, items]) => (
            <div key={title} className="mk-cover-col">
              <p className="mk-cover-n">{num}</p>
              <h3>{title}</h3>
              <ul className="mk-tags">
                {items.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/** The rule the product is built on, set large on a grey band. */
export function Principle({ n }: { n: string }) {
  return (
    <section className="mk-section mk-band" id="principle">
      <div className="mk-wrap">
        <div className="mk-principle" data-reveal>
          <div className="mk-principle-art">
            <ApprovalCard />
          </div>
          <div>
            <Eyebrow n={n}>The rule it is built on</Eyebrow>
            <blockquote>
              <span className="q" aria-hidden="true">
                “
              </span>
              An agent can propose a change to your architecture. Only a person on your team can approve it, for one exact commit.
            </blockquote>
            <p className="mk-principle-by">
              <i className="sq" aria-hidden="true" />
              <b>Approvals need a signed-in person</b>
              <span>A token, an agent&apos;s included, can propose but never approve</span>
            </p>
          </div>
        </div>
      </div>
      <FeltScene name="principle" set="gate" cast={["note", "tag", "vox", "bit"]} className="mk-section-scene" />
    </section>
  );
}
