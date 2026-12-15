import { pageMeta, SITE_DESCRIPTION } from "@/lib/seo";
import { currentUser } from "@/lib/auth";
import { planAllowanceText, planPrices, priceHeadline } from "@/lib/billing";
import { getEnv } from "@/lib/env";
import { CtaBand, Eyebrow, Faq, Icon, PrimaryCta, SectionHead } from "@/components/marketing";
import { PrComment, RuleMini, TileField } from "@/components/marketing-art";
import { RulePanel, ToolCall } from "@/components/product-snips";
import { ProductMock } from "@/components/product-mock";
import { Desktop } from "@/components/desktop";
import { FeltScene } from "@/components/felt";
import { LogoStrip } from "@/components/logo-strip";
import { Compare, Explainer, GetStarted, Services, Trust } from "@/components/home-sections";
import { Coverage, Principle, UseCases } from "@/components/home-more";
import { JungleCanopy, JungleDefs, JungleHead } from "@/components/jungle";
import { LanguageStrip } from "@/components/language-strip";
import { CustomerStrip } from "@/components/customer-strip";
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

const TOOLS: Array<{ label: string; name: string; text: string; panel: string; status: string; tone: string }> = [
  {
    label: "Before it edits a file",
    name: "get_rules_for_path",
    text: "The module a file belongs to, what it may import, the naming style and the entry points of the modules it may use.",
    panel: "src/services/billing.ts",
    status: "3 rules apply",
    tone: "",
  },
  {
    label: "Before it adds an import",
    name: "check_import",
    text: "Whether one import is allowed and, if not, which rule it breaks and what to import instead.",
    panel: "services → ui/Button",
    status: "Blocked · LAYER01",
    tone: "bad",
  },
  {
    label: "Before it finishes",
    name: "check_change",
    text: "The planned files, checked whole, with the cycles the change would add, before anything is written.",
    panel: "4 planned files",
    status: "Passes",
    tone: "ok",
  },
  {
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
    ["Which languages?", "TypeScript, JavaScript, React, Vue single file components with Nuxt's auto imports, Svelte, Astro, Python, Go, Java, Kotlin, C#, PHP, Rust, Ruby, Swift and Dart. Imports are read with a real parser or tokenizer, so a comment or a string cannot hide one, and code that cannot be read fails the check instead of passing."],
    ["Do I have to write the rules?", "No. Voxium reads your import graph and proposes modules, a layer order and rules, each with how sure it is. You review the draft before anything is written."],
    ["Can it protect our APIs?", "Yes. List your OpenAPI, protobuf or JSON Schema files as contracts. A pull request that adds to one passes; one that removes an endpoint, renames a field or changes a type needs an Owner or Team Leader to approve that exact commit, and the approver sees what breaks and who uses it."],
    ["We have many repositories. Does that work?", "Yes. Describe your services once on the System page: which repository each lives in, the APIs it offers and who uses them. Each repository takes its part through a pull request, and a breaking change then names the services in other repositories it would break."],
    ["Can it stop services writing each other's tables?", "Yes. List your tables on the System page, each with the service that owns it. Voxium reads the SQL in your code and migrations and the calls of ORMs such as Prisma, Drizzle, SQLAlchemy and GORM, and a pull request that writes a table another service owns fails. Topics and buckets work the same way. Writes there today can be kept as known issues."],
    ["Does it work with GitLab?", "Yes, for merge requests on GitLab.com or your own GitLab: create a workspace, connect a project with an access token, and each merge request gets the voxium/rules status and a note. The trend, the map and the Coding agents report work there too, and module owners approve changes to their own rules. Proposals and setup from the browser are for GitHub."],
    ["And Bitbucket?", "Yes, for pull requests on Bitbucket Cloud: connect a repository with an access token, and each pull request gets the voxium/rules build status and one comment that is kept up to date. Every push to the main branch updates the trend, the map and the Coding agents report. Proposals and setup from the browser are for GitHub."],
    ["Does it work with Jira or Linear?", "Yes, on the Team plan. Known issues, grouped by rule and module, and approved rule changes become tickets in the project or team each repository chooses, and a ticket is resolved when its debt is paid. Tickets name rules and modules, never code."],
    ["What is the health score?", "One number from 0 to 100 for how well a GitHub repository keeps to its rules, on every plan. 80 and above is good, below 50 is poor. Voxium shows what moves it, scores the whole organization too, and gives you a README badge if you turn one on."],
    ["Can I ask questions about our architecture?", "Yes. On a repository's Ask page, type a question such as \"May web import from data?\" Whether one module may import another is worked out by the check itself, on every plan. On the Team plan, Claude answers in words, and each statement links to the rule, module or decision it rests on. The check decides what may merge, not the answer."],
    ["Can Voxium tell our other tools what happens?", "Yes, on the Team plan. Notifications go to Slack, Microsoft Teams and Discord, signed webhooks tell your own systems about checks, violations and rule changes, and a read-only API returns the results. None of them carry code."],
    ["How do I sign in?", "With an email address and a password, or with GitHub, GitLab or Google. On the Organization plan, people can also sign in through your company's own provider. Then you connect GitHub, GitLab or Bitbucket, and invite your team."],
    ["What if Voxium is down?", "The rules live in voxium/architecture.json in your repository, so the CLI and CI keep enforcing them without the platform."],
  ],
  Agents: [
    ["Which agents does it work with?", "Claude Code, Cursor, Copilot, Codex and any agent that reads AGENTS.md or speaks MCP."],
    ["Can an agent loosen the rules to make its code pass?", "Not quietly. A pull request that changes the rules, the baseline, the check's workflow or the rules block in CLAUDE.md fails until an Owner or Team Leader approves that exact commit."],
    ["Which agent breaks our rules most?", "The Coding agents report shows it, for a repository or the whole organization: pull requests by Claude Code, Copilot, Cursor, Devin, Codex and others, how often each breaks a rule, which rules, and the trend by week. Voxium tells the agent from the author, the commits, the branch name and the description, never from the code."],
    ["Can developers see a violation before they push?", "Yes. The CLI checks staged files before a commit, and the VS Code extension and the JetBrains plugin mark a violation as you type, with the rule, its reason and a fix. Both read the rules and your files on your machine and send nothing. Neither is on a marketplace yet: build them from the Voxium repository."],
    ["Can an agent approve a change?", "No. Approving takes a signed in browser session in Voxium, so a GitHub token, such as an agent's, can propose but never approve."],
  ],
  "Privacy and control": [
    ["Does Voxium keep my source code?", "No. Each check reads the repository archive in memory and keeps only the result: module names, rule ids, counts and the violations it found."],
    ["Does it write to my default branch?", "No. Everything Voxium writes, from the setup to a regenerated CLAUDE.md, arrives as a pull request for you to review and merge."],
    ["Who can change the rules?", "Owners and Team Leaders, as GitHub reports them at the moment it matters, and a Team Leader can be limited to some repositories. A module can name its own owners, who approve changes to that module's rules. Anyone can propose a change, in a form or by moving modules on the map. Every merged change lands in a decision log."],
    ["Does it support single sign-on?", "Yes, on the Organization plan, with OpenID Connect: Okta, Microsoft Entra ID, Google Workspace, Auth0 and other standard providers. You prove your domain with a DNS record, and can require the company sign-in for your organization. SAML is not supported."],
    ["Is my code sent to an AI model?", "Only if you turn it on or ask for it. With the advisory review on for a repository, each pull request's diff goes to Anthropic, Claude reviews it against the rules you wrote in words, and the findings go to the pull request as a comment; it never blocks a merge. With fix suggestions on, the changed lines of files that break a rule go too. When you ask Voxium to pay down debt, the files with those known issues go to Anthropic, and the fixes that hold up come back as a pull request. Voxium keeps neither the code nor the answers. A question on the Ask page sends the question and the rules, modules and decisions that go with it, never code."],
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
      <JungleDefs />
      {/* Hero: the title set large, the felt cast on a branch under it, then the running dashboard */}
      <section className="mk-hero">
        <div className="mk-wrap mk-hero-in">
          {message && (
            <p className="mk-alert" role="alert">
              {message}
            </p>
          )}
          <div className="mk-hero-top">
            <p>
              Architecture guardrails
              <br />
              for coding agents
            </p>
            <p className="live">
              <i aria-hidden="true" /> Checking pull requests on GitHub, GitLab and Bitbucket
            </p>
          </div>
          <div className="mk-hero-bottom">
            <h1 className="mk-display">
              <span>Agents write.</span> <span className="soft">Rules hold.</span>
            </h1>
            <div className="mk-hero-side">
              <p className="mk-sub">
                Agents write the code. Your architecture stays. Define it once: Voxium gives it to every developer and coding agent, checks every pull request
                against it, and makes changing it a deliberate, approved act.
              </p>
              <div className="mk-actions">
                <PrimaryCta signedIn={signedIn} />
                <a className="mk-btn mk-btn-ghost" href="/how-it-works">
                  See how it works
                </a>
              </div>
            </div>
          </div>
        </div>
        <FeltScene name="hero" set="jungle" cast={["tag", "bit", "vox", "loop", "note"]} className="mk-hero-scene" />
      </section>
      <section className="mk-hero-after">
        <div className="mk-wrap">
          <LogoStrip />
        </div>
        <div className="mk-stage">
          <Desktop>
            <ProductMock />
          </Desktop>
          <p className="mk-note">Example data</p>
        </div>
        <LanguageStrip />
        <CustomerStrip />
      </section>

      {/* 01 The platform */}
      <section className="mk-section" id="platform">
        <JungleCanopy seed={1} fly />
        <div className="mk-wrap">
          <div className="mk-statement-row">
            <Eyebrow n="01">The platform</Eyebrow>
            <p className="mk-statement" data-reveal>
              Good architecture feels invisible. Voxium keeps the design your team agreed on in front of every agent, on every pull request.{" "}
              <span>Fewer upward imports. No quiet rule changes. One source of truth that lives in your repository, with your team in control.</span>
            </p>
          </div>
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
        <JungleCanopy seed={2} sparse narrow dart />
        <div className="mk-wrap">
          <JungleHead left="a" right="b" fly="left">
            <SectionHead n="02" label="Why drift happens" title="Tests pass. Features work. The codebase drifts." center />
          </JungleHead>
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
            <figure className="mk-art-card" data-reveal>
              <div className="mk-art-card-pic">
                <RulePanel kind="layers" />
              </div>
              <figcaption>
                <span>Fig. 02</span> One import up, and the check stops it
              </figcaption>
            </figure>
          </div>
        </div>
      </section>

      <UseCases n="03" />

      {/* 04 Everywhere */}
      <section className="mk-section">
        <JungleCanopy seed={4} narrow fly />
        <div className="mk-wrap">
          <JungleHead left="c" right="a" fly="right">
            <SectionHead
              n="04"
              label="Everywhere it matters"
              title="One architecture. Every agent, every pull request."
              sub="The same rules reach the files agents read, the tools they call, the check on every pull request and the CLI in your terminal."
              center
            />
          </JungleHead>
          <div className="mk-tiles-card" data-reveal>
            <TileField />
            <FeltScene name="tiles" cast={["bit", "vox", "loop"]} className="mk-tiles-scene" />
          </div>
        </div>
      </section>

      {/* 05 Tools */}
      <section className="mk-section">
        <JungleCanopy seed={5} dart />
        <div className="mk-wrap">
          <SectionHead n="05" label="Meet your agent's new tools" title="A little architecture. At every step of the change." center />
        </div>
        <div className="mk-rail" tabIndex={0} aria-label="Agent tools, scroll sideways for more">
          {TOOLS.map((t, i) => (
            <article key={t.name} className="mk-tool">
              <div className="mk-tool-art">
                <ToolCall name={t.name} />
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

      {/* 06 Rules, on a grey band */}
      <section className="mk-section mk-heat">
        <JungleCanopy seed={6} sparse narrow />
        <div className="mk-wrap">
          <JungleHead left="b" right="c">
            <SectionHead
              n="06"
              label="Small rules. Big structure."
              title="Start with what your architecture already means."
              sub="Voxium proposes these from your import graph, and records today's violations as a baseline so day one is green."
              center
            />
          </JungleHead>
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
        <FeltScene name="rules" set="shelves" cast={["note", "bit", "vox"]} labels={["ui", "services", "data"]} className="mk-section-scene" />
      </section>

      {/* 07 In the pull request */}
      <section className="mk-section">
        <JungleCanopy seed={7} fly />
        <div className="mk-wrap">
          <SectionHead n="07" label="In the pull request" title="A clear, fixable reason. On the line that broke it." />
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

      {/* 08 to 14: what it reads, how it compares, across services, the rule it is built on, why it is safe, how to start */}
      <Coverage n="08" />
      <Compare n="09" />
      <Services n="10" />
      <Principle n="11" />
      <Trust n="12" />
      <GetStarted n="13" signedIn={signedIn} />

      {/* 15 Pricing */}
      <section className="mk-section">
        <JungleCanopy seed={15} sparse dart />
        <div className="mk-wrap">
          <SectionHead n="15" label="Room to grow" title="Free on one repository. Plans for every team." sub={prices ? "One price for the whole organization, with developers included, monthly or yearly. Cancel any time. Enterprise by contract." : "Plans and prices are not final yet."}>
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
                <li>The architecture health score and its badge</li>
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
                <li>Private repositories on GitHub, GitLab and Bitbucket without a limit</li>
                <li>Advisory AI review of pull requests, if you turn it on</li>
                <li>Answers to questions about your architecture</li>
                <li>Slack, Teams and Discord, webhooks and an API</li>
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
                <li>Single sign-on with your own provider</li>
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

      {/* 16 FAQ */}
      <section className="mk-section" id="faq">
        <JungleCanopy seed={16} narrow fly />
        <div className="mk-wrap">
          <JungleHead left="a" right="c" fly="left">
            <SectionHead n="16" label="A little more clarity" title="Answers to the questions that come up first." center />
          </JungleHead>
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

      <CtaBand signedIn={signedIn} jungle />
    </>
  );
}
