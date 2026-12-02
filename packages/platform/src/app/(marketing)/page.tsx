import { pageMeta, SITE_DESCRIPTION } from "@/lib/seo";
import { currentUser } from "@/lib/auth";
import { planAllowanceText, planPrices, priceHeadline } from "@/lib/billing";
import { getEnv } from "@/lib/env";
import { CtaBand, Eyebrow, Faq, Icon, PrimaryCta, SectionHead } from "@/components/marketing";
import { LayerStack, PrComment, ProductMock, RuleMini, TileField, ToolObject } from "@/components/marketing-art";
import { LogoStrip } from "@/components/logo-strip";
import { ShaderCanvas } from "@/components/shader-canvas";
import { Compare, Explainer, GetStarted, Services, Trust } from "@/components/home-sections";
import "./home.css";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  bad_state: "Sign in expired or was opened twice. Please try again.",
  oauth_failed: "GitHub did not complete the sign in. Please try again.",
  github_unavailable: "Could not read your access from GitHub, so you were not signed in. Please try again.",
};

const PROBLEMS: Array<[string, string]> = [
  ["Agents take the shortest path", "They optimise for code that runs and passes tests, so they cross a module boundary whenever it is quicker."],
  ["The design lives in a wiki", "Agents do not read wikis or attend standups. The architecture you agreed on never reaches the code they write."],
  ["Reviews cannot see drift", "A reviewer has minutes for a large generated diff. One import upward at a time, the structure slips away."],
  ["AI reviewers share the blind spot", "They judge each diff on its own, with no durable memory of the decisions your team made."],
];

const TOOLS: Array<{ kind: "cube" | "orb" | "ring" | "prism"; label: string; name: string; text: string; panel: string; status: string; tone: string }> = [
  {
    kind: "cube",
    label: "Before it edits a file",
    name: "get_rules_for_path",
    text: "The module a file belongs to, what it may import, the naming style and the entry points of the modules it may use.",
    panel: "src/services/billing.ts",
    status: "3 rules apply",
    tone: "",
  },
  {
    kind: "orb",
    label: "Before it adds an import",
    name: "check_import",
    text: "Whether one import is allowed and, if not, which rule it breaks and what to import instead.",
    panel: "services → ui/Button",
    status: "Blocked · LAYER01",
    tone: "bad",
  },
  {
    kind: "ring",
    label: "Before it finishes",
    name: "check_change",
    text: "The planned files, checked whole, with the cycles the change would add, before anything is written.",
    panel: "4 planned files",
    status: "Passes",
    tone: "ok",
  },
  {
    kind: "prism",
    label: "When the rules should change",
    name: "propose_architecture_change",
    text: "A proposal for a Team Leader to approve in Voxium. An agent can suggest a change; it can never approve one.",
    panel: "Allow web → shared/ui",
    status: "Waiting for approval",
    tone: "accent",
  },
];

const RULES: Array<{ kind: "layers" | "deny" | "external" | "cycles" | "naming" | "public"; title: string; text: string }> = [
  { kind: "layers", title: "Layers", text: "Modules import only from the layers below them." },
  { kind: "deny", title: "Dependencies", text: "Keep two modules apart, whatever the layers say." },
  { kind: "external", title: "Packages", text: "A database client, only where data lives." },
  { kind: "cycles", title: "Cycles", text: "Catch the import that would close a loop between modules." },
  { kind: "naming", title: "Naming and placement", text: "File names in your style, and files of a kind where they belong." },
  { kind: "public", title: "Public API", text: "Other modules use the entry point, not the insides." },
];

const EXAMPLES = [
  {
    eyebrow: "A layer crossed",
    rule: "LAYER01",
    file: "src/services/billing.ts",
    line: 3,
    verdict: "bad" as const,
    why: "Services sit below ui so that business logic never depends on how it is shown.",
    fix: "Move formatPrice into services/pricing and import it from there.",
  },
  {
    eyebrow: "A package out of place",
    rule: "EXT01",
    file: "src/ui/OrderTable.tsx",
    line: 1,
    verdict: "bad" as const,
    why: "Only data talks to the database, so queries stay in one place and can be tested.",
    fix: "Call orders.list() from services/orders instead of importing pg.",
  },
  {
    eyebrow: "Agent rules edited",
    rule: "PROTECTED",
    file: "CLAUDE.md",
    line: 12,
    verdict: "warn" as const,
    why: "The Voxium block is how agents learn the rules, so changing it is a change to the rules.",
    fix: "A Team Leader approves this exact commit in Voxium, or the block is restored.",
  },
  {
    eyebrow: "A contract broken",
    rule: "CONTRACT",
    file: "api/openapi.yaml",
    line: 41,
    verdict: "warn" as const,
    why: "The web app and the billing service call GET /users/{id}. Removing it breaks them the moment this merges.",
    fix: "Keep the old endpoint until its users move, or a Team Leader approves this exact commit.",
  },
];

const FAQS: Record<string, Array<[string, string]>> = {
  General: [
    ["What is Voxium?", "A platform where a team defines its architecture once, gives it to every developer and coding agent, checks every pull request against it, and changes it only through an approved proposal."],
    ["Which languages?", "TypeScript, JavaScript, React, Vue single file components, Python, Go, Java, Kotlin, C#, PHP and Rust. Imports are read with a real parser or tokenizer, so a comment or a string cannot hide one, and code that cannot be read fails the check instead of passing."],
    ["Do I have to write the rules?", "No. Voxium reads your import graph and proposes modules, a layer order and rules, each with how sure it is. You review the draft before anything is written."],
    ["Can it protect our APIs?", "Yes. List your OpenAPI, protobuf or JSON Schema files as contracts. A pull request that adds to one passes; one that removes an endpoint, renames a field or changes a type needs an Owner or Team Leader to approve that exact commit, and the approver sees what breaks and who uses it."],
    ["We have many repositories. Does that work?", "Yes. Describe your services once on the System page: which repository each lives in, the APIs it offers and who uses them. Each repository takes its part through a pull request, and a breaking change then names the services in other repositories it would break."],
    ["Can it stop services writing each other's tables?", "Yes. List your tables on the System page, each with the service that owns it. Voxium reads the SQL in your code and migrations and the calls of ORMs such as Prisma, Drizzle, SQLAlchemy and GORM, and a pull request that writes a table another service owns fails. Topics and buckets work the same way. Writes there today can be kept as known issues."],
    ["Does it work with GitLab?", "Yes, for merge requests on GitLab.com or your own GitLab: create a workspace, connect a project with an access token, and each merge request gets the voxium/rules status and a note. Proposals and setup from the browser are for GitHub."],
    ["How do I sign in?", "With an email address and a password, or with GitHub, GitLab or Google. Then you connect GitHub or GitLab, and invite your team."],
    ["What if Voxium is down?", "The rules live in voxium/architecture.json in your repository, so the CLI and CI keep enforcing them without the platform."],
  ],
  Agents: [
    ["Which agents does it work with?", "Claude Code, Cursor, Copilot, Codex and any agent that reads AGENTS.md or speaks MCP."],
    ["Can an agent loosen the rules to make its code pass?", "Not quietly. A pull request that changes the rules, the baseline, the check's workflow or the rules block in CLAUDE.md fails until an Owner or Team Leader approves that exact commit."],
    ["Can an agent approve a change?", "No. Approving takes a signed in browser session in Voxium, so a GitHub token, such as an agent's, can propose but never approve."],
  ],
  "Privacy and control": [
    ["Does Voxium keep my source code?", "No. Each check reads the repository archive in memory and keeps only the result: module names, rule ids, counts and the violations it found."],
    ["Does it write to my default branch?", "No. Everything Voxium writes, from the setup to a regenerated CLAUDE.md, arrives as a pull request for you to review and merge."],
    ["Who can change the rules?", "Owners and Team Leaders, as GitHub reports them at the moment it matters. Every merged change lands in a decision log."],
    ["Is my code sent to an AI model?", "Only if you turn on the advisory review for a repository. Then each pull request's diff goes to Anthropic, Claude reviews it against the rules you wrote in words, and the findings go to the pull request as a comment. It never blocks a merge, and Voxium keeps neither the diff nor the findings."],
  ],
};

export const metadata = pageMeta({
  title: "Voxium: architecture guardrails for coding agents",
  description: SITE_DESCRIPTION,
  path: "/",
  image: "home",
});

/** What Voxium is, for search engines: a developer tool, free to start. Only fixed text, so nothing from a request ends up here. */
const STRUCTURED = JSON.stringify({
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "Voxium",
  applicationCategory: "DeveloperApplication",
  operatingSystem: "Web",
  description: SITE_DESCRIPTION,
  offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
}).replace(/</g, "\\u003c");

export default async function Home({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const message = error ? ERRORS[error] : undefined;
  const user = await currentUser().catch(() => null);
  const signedIn = Boolean(user);
  // The paid plans' prices, from Chargebee. Without billing, or when Chargebee cannot be reached, they show as Soon.
  const prices = await planPrices(getEnv());
  const team = prices ? priceHeadline(prices.team) : null;
  const org = prices ? priceHeadline(prices.org) : null;
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: STRUCTURED }} />
      {/* Hero */}
      <section className="mk-hero">
        <div className="mk-glow" aria-hidden="true" />
        <div className="mk-grid-bg" aria-hidden="true" />
        <ShaderCanvas scene="hero" className="blend" />
        <div className="mk-wrap">
          {message && (
            <p className="mk-alert" role="alert">
              {message}
            </p>
          )}
          <Eyebrow center>Architecture guardrails for coding agents</Eyebrow>
          <h1 className="mk-display">
            <span>Agents write the code.</span> <span className="soft">Your architecture stays.</span>
          </h1>
          <p className="mk-sub">
            Define your architecture once. Voxium gives it to every developer and coding agent, checks every pull request against it, and makes changing it
            a deliberate, approved act.
          </p>
          <div className="mk-actions center">
            <PrimaryCta signedIn={signedIn} />
            <a className="mk-btn mk-btn-ghost" href="/how-it-works">
              See how it works
            </a>
          </div>
          <LogoStrip />
        </div>
        <div className="mk-stage">
          <div className="mk-stage-tilt">
            <ProductMock />
          </div>
          <p className="mk-note">Example data</p>
        </div>
      </section>

      {/* 01 The platform */}
      <section className="mk-section" id="platform">
        <div className="mk-wrap">
          <Eyebrow n="01">The platform</Eyebrow>
          <p className="mk-statement" data-reveal>
            Good architecture feels invisible. Voxium keeps the design your team agreed on in front of every agent, on every pull request.{" "}
            <span>Fewer upward imports. No quiet rule changes. One source of truth that lives in your repository, with your team in control.</span>
          </p>
          <Explainer />
          <div className="mk-stats" data-reveal>
            <div>
              <p>Architecture file, in your repo</p>
              <strong>01</strong>
            </div>
            <div>
              <p>Kinds of rule, checked by code</p>
              <strong>09</strong>
            </div>
            <div>
              <p>Rule changes approved by a person</p>
              <strong>100%</strong>
            </div>
          </div>
        </div>
      </section>

      {/* 02 The problem */}
      <section className="mk-section">
        <div className="mk-wrap">
          <SectionHead n="02" label="Why drift happens" title="Tests pass. Features work. The codebase drifts." center />
          <div className="mk-problem">
            <ol className="mk-numbered">
              {PROBLEMS.map(([title, text], i) => (
                <li key={title} data-reveal>
                  <span className="num">{String(i + 1).padStart(2, "0")}</span>
                  <h3>{title}</h3>
                  <p>{text}</p>
                </li>
              ))}
            </ol>
            <div className="mk-art-card" data-reveal>
              <LayerStack />
            </div>
          </div>
        </div>
      </section>

      {/* 03 Everywhere */}
      <section className="mk-section">
        <div className="mk-wrap">
          <SectionHead
            n="03"
            label="Everywhere it matters"
            title="One architecture. Every agent, every pull request."
            sub="The same rules reach the files agents read, the tools they call, the check on every pull request and the CLI in your terminal."
            center
          />
          <div className="mk-tiles-card" data-reveal>
            <TileField />
          </div>
        </div>
      </section>

      {/* 04 Tools */}
      <section className="mk-section">
        <div className="mk-wrap">
          <SectionHead n="04" label="Meet your agent's new tools" title="A little architecture. At every step of the change." center />
        </div>
        <div className="mk-rail" tabIndex={0} aria-label="Agent tools, scroll sideways for more">
          {TOOLS.map((t, i) => (
            <article key={t.name} className="mk-tool">
              <div className="mk-tool-art">
                <ToolObject kind={t.kind} />
              </div>
              <div className="mk-tool-text">
                <Eyebrow n={String(i + 1).padStart(2, "0")}>{t.label}</Eyebrow>
                <h3>
                  <code>{t.name}</code>
                </h3>
                <p>{t.text}</p>
                <div className="mk-tool-panel">
                  <span>{t.panel}</span>
                  <b className={`chip ${t.tone}`}>
                    <i /> {t.status}
                  </b>
                </div>
              </div>
            </article>
          ))}
        </div>
        <div className="mk-wrap">
          <p className="mk-note left">Statuses are examples. The MCP server runs from the rules in your repository, offline.</p>
        </div>
      </section>

      {/* 05 Rules, on the signal colour */}
      <section className="mk-section mk-heat">
        <div className="mk-heat-bg" aria-hidden="true">
          <ShaderCanvas scene="heat" />
        </div>
        <div className="mk-wrap">
          <SectionHead
            n="05"
            label="Small rules. Big structure."
            title="Start with what your architecture already means."
            sub="Voxium proposes these from your import graph, and records today's violations as a baseline so day one is green."
            center
          />
          <div className="mk-rules">
            {RULES.map((r, i) => (
              <article key={r.title} className="mk-rule" data-reveal>
                <RuleMini kind={r.kind} />
                <p className="mk-eyebrow"><span className="n">Rule / {String(i + 1).padStart(2, "0")}</span></p>
                <h3>{r.title}</h3>
                <p>{r.text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* 06 In the pull request */}
      <section className="mk-section">
        <div className="mk-wrap">
          <SectionHead n="06" label="In the pull request" title="A clear, fixable reason. On the line that broke it." />
        </div>
        <div className="mk-rail mk-rail-wide" tabIndex={0} aria-label="Example pull request comments, scroll sideways for more">
          {EXAMPLES.map((e) => (
            <article key={e.rule} className="mk-example">
              <div className="mk-example-text">
                <Eyebrow>{e.eyebrow}</Eyebrow>
                <p className="mk-quote">“{e.why}”</p>
                <p className="who">
                  <b>Rule {e.rule}</b>
                  <span>with its rationale, written by your team</span>
                </p>
              </div>
              <div className="mk-example-art">
                <PrComment {...e} />
              </div>
            </article>
          ))}
        </div>
        <div className="mk-wrap">
          <div className="mk-proof" data-reveal>
            <div className="mk-proof-lead">
              <p>The same message, everywhere.</p>
              <span>In the status, in a comment on the line, and to an agent before it writes.</span>
            </div>
            <div>
              <strong>Base branch</strong>
              <p>A pull request is judged by the rules it would merge into</p>
            </div>
            <div>
              <strong>One commit</strong>
              <p>Every approval is for an exact commit, and only that commit</p>
            </div>
            <div>
              <strong>Zero</strong>
              <p>Lines of your source code that Voxium stores</p>
            </div>
          </div>
          <p className="mk-note left">Example comments.</p>
        </div>
      </section>

      {/* 07 to 10: how it compares, across services, why it is safe, and how to start */}
      <Compare n="07" />
      <Services n="08" />
      <Trust n="09" />
      <GetStarted n="10" signedIn={signedIn} />

      {/* 11 Pricing */}
      <section className="mk-section">
        <div className="mk-wrap">
          <SectionHead n="11" label="Room to grow" title="Free on one repository. Plans for every team." sub={prices ? "One price for the whole organization, with developers included, monthly or yearly. Cancel any time. Enterprise by contract." : "Plans and prices are not final yet."}>
            <a className="mk-btn mk-btn-ghost" href="/pricing">
              Compare plans <Icon name="arrow" size={16} />
            </a>
          </SectionHead>
          <div className="mk-plans">
            <article className="mk-plan" data-reveal>
              <h3>Free</h3>
              <p className="price">
                $0<span> / month</span>
              </p>
              <p className="for">For solo developers, and to try Voxium.</p>
              <ul>
                <li>CLI and MCP server, offline</li>
                <li>Public repositories, and one private one</li>
                <li>Checks, proposals, history and the audit log</li>
              </ul>
              <a className="mk-btn mk-btn-dark" href="/signup">Start free</a>
            </article>
            <article className="mk-plan featured" data-reveal>
              <h3>
                Team <span className="tag">Most teams</span>
              </h3>
              <p className="price">
                {team ? (
                  <>
                    {team.price}
                    <span>{team.unit}</span>
                  </>
                ) : (
                  "Soon"
                )}
              </p>
              {team?.more && <p className="more">{team.more}</p>}
              {team && <p className="more">{planAllowanceText(prices, "team")}</p>}
              <p className="for">For teams that ship with agents.</p>
              <ul>
                <li>Everything in Free</li>
                <li>Private repositories and GitLab projects without a limit</li>
                <li>Advisory AI review of pull requests, if you turn it on</li>
                <li>Slack notifications</li>
                <li>The hosted MCP server for cloud agents</li>
              </ul>
              {team ? (
                <a className="mk-btn mk-btn-light" href={signedIn ? "/billing?plan=team" : "/signup"}>
                  Choose Team
                </a>
              ) : (
                <a className="mk-btn mk-btn-light" href="/pricing">Talk to us</a>
              )}
            </article>
            <article className="mk-plan" data-reveal>
              <h3>Organization</h3>
              <p className="price">
                {org ? (
                  <>
                    {org.price}
                    <span>{org.unit}</span>
                  </>
                ) : (
                  "Soon"
                )}
              </p>
              {org?.more && <p className="more">{org.more}</p>}
              {org && <p className="more">{planAllowanceText(prices, "org")}</p>}
              <p className="for">For organizations with many repositories and services.</p>
              <ul>
                <li>Everything in Team</li>
                <li>Organization rule sets with overrides that expire</li>
                <li>The system map: API contracts across repositories</li>
                <li>Who owns each table, topic and bucket</li>
              </ul>
              {org ? (
                <a className="mk-btn mk-btn-dark" href={signedIn ? "/billing?plan=org" : "/signup"}>
                  Choose Organization
                </a>
              ) : (
                <a className="mk-btn mk-btn-dark" href="/pricing">Talk to us</a>
              )}
            </article>
          </div>
        </div>
      </section>

      {/* 12 FAQ */}
      <section className="mk-section" id="faq">
        <div className="mk-wrap">
          <SectionHead n="12" label="A little more clarity" title="Answers to the questions that come up first." center />
          <div className="mk-faq-layout">
            <aside className="mk-ask-card" data-reveal>
              <h3>Got questions?</h3>
              <p>Tell us about your repositories and your agents. We will help you find where to start.</p>
              <a className="mk-btn mk-btn-light" href="/pricing#contact">
                Let’s talk
              </a>
            </aside>
            <div className="mk-tabs">
              {Object.keys(FAQS).map((tab, i) => (
                <input key={tab} type="radio" name="faq-tab" id={`faq-${i}`} defaultChecked={i === 0} className="mk-tab-input" />
              ))}
              <div className="mk-tab-list" role="presentation">
                {Object.keys(FAQS).map((tab, i) => (
                  <label key={tab} htmlFor={`faq-${i}`}>
                    {tab}
                  </label>
                ))}
              </div>
              {Object.entries(FAQS).map(([tab, items], i) => (
                <div key={tab} className={`mk-tab-panel p${i}`}>
                  <Faq items={items} />
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <CtaBand signedIn={signedIn} />
    </>
  );
}
