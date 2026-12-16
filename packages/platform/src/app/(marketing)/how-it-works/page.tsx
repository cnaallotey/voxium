import type { ReactNode } from "react";
import { currentUser } from "@/lib/auth";
import { CtaBand, Eyebrow, Icon, PageHero, PrimaryCta, SectionHead, type IconName } from "@/components/marketing";
import { FeltScene, FeltStory } from "@/components/felt";
import { JungleCanopy, JungleDefs, JungleHead } from "@/components/jungle";
import { PrComment, RuleMini } from "@/components/marketing-art";
import { ProductMock } from "@/components/product-mock";
import { ServiceMapArt } from "@/components/home-sections";
import "../home.css";
import "./how.css";

// The header shows who is signed in, so every page is rendered for its request.
import { pageMeta } from "@/lib/seo";
export const dynamic = "force-dynamic";

export const metadata = pageMeta({ title: "How it works", description: "Voxium infers your architecture, puts the rules where coding agents read them, checks every pull request against the rules of its base branch, keeps services to the system map, and changes the rules only through approved proposals.", path: "/how-it-works", image: "how-it-works" });

const LOOP: Array<[IconName, string, string]> = [
  ["spark", "Define", "Voxium scans the import graph, detects folders, layers and frameworks, and proposes modules, a layer order and rules, each with how sure it is. Keep, rename, re-path or reorder what it found, or start from a template."],
  ["bot", "Feed agents", "The rules go into a managed block in CLAUDE.md, AGENTS.md and the Cursor rules, with every rule's rationale. The MCP server answers before an agent writes."],
  ["shield", "Enforce", "Every pull request is checked by the rules on its base branch, so it cannot pass by editing its own. New violations fail the voxium/rules status; today's are tracked as debt."],
  ["cycle", "Evolve", "Changing the rules is a proposal, drawn on the map, edited in a form or sent by an agent. Voxium writes the pull request, lists what would newly fail, and a Team Leader approves that exact commit. Every merged change lands in a decision log."],
];

const SETUP: Array<[string, string]> = [
  ["Connect GitHub, GitLab or Bitbucket", "Sign up with an email address, GitHub, GitLab or Google. Install the Voxium GitHub App on the repositories you choose, or connect a GitLab project or a Bitbucket repository with an access token."],
  ["Review the draft", "Voxium infers the architecture from the default branch and shows each module's files, how cleanly each layer points down, and each rule's violations today."],
  ["Open the setup pull request", "It adds voxium/architecture.json, the baseline, the agent rules and a suggested CODEOWNERS naming your Team Leaders. Nothing is written before you open it."],
  ["Merge, and require the check", "Require voxium/rules, with the Voxium app as its source, in branch protection. From then on every pull request is judged."],
];

const PR_FLOW: Array<[string, string]> = [
  ["Judged by the branch it merges into", "Voxium reads the pull request's code in memory and checks it against the rules on its base branch, so a pull request cannot pass by loosening its own rules."],
  ["New violations fail, old ones are debt", "Anything new fails the voxium/rules status. Violations recorded in the baseline count as debt, not failures, so an existing codebase starts green."],
  ["A reason on the line that broke it", "Each violation becomes a comment on its line, with the rationale your team wrote for the rule and how to fix it."],
  ["Rule changes wait for a person", "A change to the architecture, the baseline, the Voxium workflow, the rules block in CLAUDE.md or an API contract fails until an Owner or Team Leader approves that exact commit in Voxium. On GitHub and GitLab, a change to one module's own rules can be approved by that module's owners."],
  ["Advice, if you want it", "With the advisory review on, Claude reads the diff against the rules you wrote in plain words and comments. It never blocks a merge."],
];

const AGENT_TOOLS: Array<[string, string, string]> = [
  ["get_rules_for_path", "Before it edits a file", "The module the file belongs to, what it may import, the naming style and the entry points of the modules it may use."],
  ["check_import", "Before it adds an import", "Whether the import is allowed and, if not, which rule it breaks and what to import instead."],
  ["check_change", "Before it finishes", "The planned files, checked whole, with any cycles the change would add, before anything is written."],
  ["get_system_context", "Before it touches another service", "The service a file belongs to, the services it may call, and who owns a table, topic or bucket."],
  ["check_service_call", "Before it calls a service", "Whether a URL, an address or an environment variable reaches a service this one may use."],
  ["propose_architecture_change", "When the rules should change", "A proposal for a Team Leader to approve in Voxium. An agent can suggest a change; it can never approve one."],
];

const AGENT_FILES = ["CLAUDE.md", "AGENTS.md", ".cursor/rules/voxium.mdc"];

const RULES: Array<{ kind: "layers" | "deny" | "external" | "cycles" | "naming" | "public"; title: string; text: string }> = [
  { kind: "layers", title: "Layers", text: "A module may import only from the layers below it." },
  { kind: "deny", title: "Dependencies", text: "Deny one module the use of another, whatever the layers allow." },
  { kind: "external", title: "Packages", text: "\"No database client outside data\": keep a package to the modules that may use it." },
  { kind: "cycles", title: "Cycles", text: "Forbid cycles between modules, and see the import that would close one." },
  { kind: "naming", title: "Naming and placement", text: "File naming styles, and where files of a kind belong." },
  { kind: "public", title: "Public API", text: "The entry points other modules may import, so insides stay inside." },
];

const SYSTEM: Array<[string, string]> = [
  ["Describe your services", "On the System page, list each service with the repository it lives in, and its folders when several share one repository."],
  ["Say what they share", "The API contracts each service offers and who uses them, and the owner of every table, topic and bucket. Voxium drafts a first version from your repositories."],
  ["Each repository takes its part", "A pull request adds the rules that concern that repository. A new version of the map reaches every repository the same way."],
  ["Every pull request is checked", "A change that breaks a contract names the services it breaks, and four rules keep code to the map."],
];

const SYSTEM_RULES: Array<[string, string]> = [
  ["SYS-CALLS", "Calls through client packages"],
  ["SYS-SERVICES", "Imports between services in one repository"],
  ["SYS-DATA", "Writes to another service's data"],
  ["SYS-URLS", "Calls by URL, variable or manifest"],
];

const MORE: Array<[IconName, string, string]> = [
  ["file", "Limits", "A maximum file size, and imports that cannot be told from the code, found and reported."],
  ["lock", "Exceptions", "Scoped to a rule and some files, with an owner, a reason and an expiry date. An expired exception fails the check."],
  ["layers", "Organization rules", "One rule set for every repository, taken through an approved pull request, with per-repository overrides that expire."],
  ["eye", "Advisory rules", "Rules in plain words, such as \"services never log personal data\". If you turn it on, Claude reviews each pull request against them and comments. Advice only: it never blocks."],
  ["branch", "GitLab merge requests", "Connect a project on GitLab.com or your own GitLab with an access token. Each merge request gets the voxium/rules status and a note, and the trend, the map and the Coding agents report work as they do on GitHub."],
  ["branch", "Bitbucket pull requests", "Connect a repository on Bitbucket Cloud with an access token. Each pull request gets the voxium/rules build status and a comment, and every push to the main branch updates the trend, the map and the Coding agents report."],
  ["chart", "Change the rules on the map", "Drag modules between layers, forbid or allow the imports drawn between them, rename or split a module. It goes out as a proposal, never straight to your branch."],
  ["shield", "Owners for each module", "Name the people, GitHub teams or GitLab groups who own a module. Their review approves a change to that module's own rules, read from the base branch so nobody can make themselves an owner."],
  ["lock", "Team Leaders by repository", "Limit a Team Leader to the repositories they lead. Everywhere else they are a Member, for approving and every other action."],
  ["spark", "Pay down debt with AI", "Pick rules with known issues. Claude proposes fixes, Voxium keeps only those that break nothing by its own rules, and opens one pull request for a person to merge."],
  ["terminal", "Fifteen languages", "TypeScript, JavaScript and React, Vue (with Nuxt's auto imports), Svelte, Astro, Python, Go, Java, Kotlin, C#, PHP, Rust, Ruby (with Rails autoloading), Swift packages and Dart, each read with its own parser or tokenizer and resolved as its compiler would, by the same rules."],
  ["bot", "Which agent broke what", "Pull requests by Claude Code, Copilot, Cursor, Devin, Codex and others, how often each breaks a rule, which rules, and whether it is getting better, for a repository or the whole organization."],
  ["eye", "Violations in VS Code", "The extension marks a violation as you type, with the rule, its reason and a fix, and warns about an import before you add it. It runs on your machine and sends nothing."],
  ["eye", "Violations in JetBrains IDEs", "The plugin marks a violation as you type in IntelliJ IDEA, WebStorm, PyCharm and the other JetBrains IDEs from 2024.3 on, with a list of every violation in the project. It needs Node.js and sends nothing."],
  ["file", "Tickets in Jira and Linear", "Known issues and approved rule changes become tickets in the project or team each repository chooses, without duplicates, and are resolved when the debt is paid."],
  ["bot", "Slack, Teams, Discord and a weekly email", "New proposals, violations that reach the default branch and exceptions about to run out, in your channel. A weekly digest for whoever wants one."],
  ["package", "Webhooks and an API", "Signed webhooks tell your own systems about finished checks, new violations and rule changes, and are tried again when they fail. A read-only API returns checks, scores and rules with a token you limit to some repositories."],
  ["chart", "A health score", "One number from 0 to 100 for each GitHub repository and the organization, with what moves it and how it changed over four weeks. A README badge shows it if you turn one on."],
  ["spark", "Ask the architecture", "Ask where code belongs, what may import what or why a rule changed. Whether an import is allowed comes from the check itself, and every sentence Claude writes links to the rule, module or decision it rests on."],
  ["lock", "Single sign-on", "People sign in through your own provider, such as Okta, Microsoft Entra ID or Google Workspace, over OpenID Connect. An Owner can require it for the whole organization."],
  ["cycle", "Fix and preview in bulk", "See what a proposed rule would fail before it is proposed, and point every import that skips a module's entry at it in one pull request."],
];

/** Numbered steps down a line, the first one lit. */
function Timeline({ steps, children }: { steps: Array<[string, string]>; children?: ReactNode }) {
  return (
    <ol className="mk-timeline">
      {steps.map(([title, text], i) => (
        <li key={title} data-reveal>
          <span className="n">{String(i + 1).padStart(2, "0")}</span>
          <h3>{title}</h3>
          <p>{text}</p>
          {i === steps.length - 1 && children}
        </li>
      ))}
    </ol>
  );
}

export default async function HowItWorks() {
  const signedIn = Boolean(await currentUser().catch(() => null));
  return (
    <>
      <JungleDefs />
      <PageHero
        label="How it works"
        scene={<FeltScene name="how" set="jungle" cast={["tag", "bit", "vox", "loop", "note"]} className="mk-page-scene" />}
        title={
          <>
            Define once. Feed every agent. <span className="soft-text">Enforce on every change.</span>
          </>
        }
        sub="The platform is where the architecture is defined, approved and watched. The repository is where it lives and where it is enforced, so CI and agents keep working even when the platform is not there."
      >
        <div className="mk-actions center">
          <PrimaryCta signedIn={signedIn} />
          <a className="mk-btn mk-btn-ghost" href="/docs">
            Read the docs
          </a>
        </div>
      </PageHero>

      <section className="mk-section">
        <JungleCanopy seed={21} fly />
        <div className="mk-wrap">
          <SectionHead n="01" label="The loop" title="Four steps. One source of truth." />
          <ol className="mk-steps">
            {LOOP.map(([icon, title, text]) => (
              <li key={title} data-reveal>
                <span className="ic">
                  <Icon name={icon} size={24} />
                </span>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="mk-section">
        <JungleCanopy seed={22} sparse narrow dart />
        <div className="mk-wrap mk-split">
          <SectionHead
            n="02"
            label="Setup"
            title="From sign in to the first enforced rule."
            sub="Without writing a rule by hand. You review everything Voxium proposes before a single file is written."
          />
          <Timeline steps={SETUP} />
        </div>
      </section>

      <section className="mk-section">
        <JungleCanopy seed={23} narrow fly />
        <div className="mk-wrap">
          <SectionHead
            n="03"
            label="On every pull request"
            title="What a pull request goes through."
            sub="The same check runs on GitHub, GitLab and Bitbucket, and the CLI runs it in CI or before a commit, from the rules in your repository."
          />
          <div className="mk-pr-flow">
            <Timeline steps={PR_FLOW} />
            <div className="mk-art-card mk-pr-art" data-reveal>
              <div className="mk-pr-status">
                <span className="chip bad">
                  <i /> voxium/rules · 1 new violation
                </span>
                <span className="chip">
                  <i /> 14 known, in the baseline
                </span>
              </div>
              <PrComment
                rule="LAYER01"
                file="src/services/billing.ts"
                line={3}
                verdict="bad"
                why="Services sit below ui so that business logic never depends on how it is shown."
                fix="Move formatPrice into services/pricing and import it from there."
              />
              <p className="mk-note">Example comment</p>
            </div>
          </div>
        </div>
        <FeltStory name="story-blocked" story="blocked" className="mk-section-scene" />
      </section>

      <section className="mk-section">
        <JungleCanopy seed={24} dart />
        <div className="mk-wrap">
          <SectionHead
            n="04"
            label="What your agents get"
            title="The rules, in the files they read and the tools they call."
            sub="A managed block in each agent's instructions holds every rule with its rationale, and is regenerated through a pull request when the rules change. The MCP server answers from the rules in your repository, offline."
          />
          <div className="mk-agent-files" data-reveal>
            {AGENT_FILES.map((f) => (
              <span key={f} className="chip accent">
                <Icon name="file" size={14} /> {f}
              </span>
            ))}
          </div>
          <div className="mk-agent-tools">
            {AGENT_TOOLS.map(([name, when, text]) => (
              <article key={name} data-reveal>
                <Eyebrow>{when}</Eyebrow>
                <h3>
                  <code>{name}</code>
                </h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
          <p className="mk-note left">A hosted MCP server answers the same checks for agents that run in the cloud, without the CLI.</p>
        </div>
      </section>

      <section className="mk-section mk-heat">
        <JungleCanopy seed={25} sparse narrow />
        <div className="mk-wrap">
          <JungleHead left="c" right="a">
            <SectionHead n="05" label="Rules" title="Say what your architecture means." center />
          </JungleHead>
          <div className="mk-rules">
            {RULES.map((r, i) => (
              <article key={r.title} className="mk-rule" data-reveal>
                <RuleMini kind={r.kind} />
                <p className="mk-eyebrow">
                  <span className="n">Rule / {String(i + 1).padStart(2, "0")}</span>
                </p>
                <h3>{r.title}</h3>
                <p>{r.text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="mk-section">
        <JungleCanopy seed={26} fly />
        <div className="mk-wrap">
          <SectionHead
            n="06"
            label="Across services"
            title="One map of your services. Every repository keeps to it."
            sub="Describe the system once. Voxium gives each repository the part that concerns it, so a pull request in one repository cannot quietly break a service in another."
          />
          <div className="mk-svc">
            <Timeline steps={SYSTEM}>
              <ul className="mk-sys-rules">
                {SYSTEM_RULES.map(([id, text]) => (
                  <li key={id}>
                    <code>{id}</code>
                    <span>{text}</span>
                  </li>
                ))}
              </ul>
            </Timeline>
            <div className="mk-art-card mk-svc-card" data-reveal>
              <ServiceMapArt />
              <p className="mk-note">Example system map</p>
            </div>
          </div>
        </div>
      </section>

      <section className="mk-section">
        <JungleCanopy seed={27} sparse dart />
        <div className="mk-wrap">
          <SectionHead n="07" label="And the rest" title="Room for the real world." />
          <div className="mk-cards">
            {MORE.map(([icon, title, text]) => (
              <article key={title} className="mk-card" data-reveal>
                <span className="ic">
                  <Icon name={icon} size={22} />
                </span>
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="mk-section">
        <JungleCanopy seed={28} narrow fly />
        <div className="mk-wrap">
          <SectionHead
            n="08"
            label="Over time"
            title="Watch the debt go down."
            sub="After every merge Voxium analyses the default branch and keeps a snapshot: debt by rule and module, exceptions by expiry, and a diagram with the imports the rules forbid highlighted. Owners get an audit log, with CSV and JSON export."
          />
          <div className="mk-stage flat" data-reveal>
            <ProductMock />
            <p className="mk-note">Example data</p>
          </div>
        </div>
      </section>

      <CtaBand signedIn={signedIn} jungle />
    </>
  );
}
