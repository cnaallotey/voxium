import { currentUser } from "@/lib/auth";
import { CtaBand, Icon, PageHero, PrimaryCta, SectionHead, type IconName } from "@/components/marketing";
import { ProductMock, RuleMini } from "@/components/marketing-art";
import { ShaderCanvas } from "@/components/shader-canvas";

// The header shows who is signed in, so every page is rendered for its request.
import { pageMeta } from "@/lib/seo";
export const dynamic = "force-dynamic";

export const metadata = pageMeta({ title: "How it works", description: "Voxium infers your architecture, puts the rules where coding agents read them, checks every pull request against the rules of its base branch, and changes them only through approved proposals.", path: "/how-it-works", image: "how-it-works" });

const LOOP: Array<[IconName, string, string]> = [
  ["spark", "Define", "Voxium scans the import graph, detects folders, layers and frameworks, and proposes modules, a layer order and rules, each with how sure it is. Keep, rename, re-path or reorder what it found, or start from a template."],
  ["bot", "Feed agents", "The rules go into a managed block in CLAUDE.md, AGENTS.md and the Cursor rules, with every rule's rationale. The MCP server answers before an agent writes."],
  ["shield", "Enforce", "Every pull request is checked by the rules on its base branch, so it cannot pass by editing its own. New violations fail the voxium/rules status; today's are tracked as debt."],
  ["cycle", "Evolve", "Changing the rules is a proposal. Voxium writes the pull request, lists what would newly fail, and a Team Leader approves that exact commit. Every merged change lands in a decision log."],
];

const SETUP: Array<[string, string]> = [
  ["Install the GitHub App", "On the account or organization, for the repositories you choose."],
  ["Review the draft", "Voxium infers the architecture from the default branch and shows each module's files, how cleanly each layer points down, and each rule's violations today."],
  ["Open the setup pull request", "It adds voxium/architecture.json, the baseline, the agent rules and a suggested CODEOWNERS naming your Team Leaders. Nothing is written before you open it."],
  ["Merge, and require the check", "Require voxium/rules, with the Voxium app as its source, in branch protection. From then on every pull request is judged."],
];

const RULES: Array<{ kind: "layers" | "deny" | "external" | "cycles" | "naming" | "public"; title: string; text: string }> = [
  { kind: "layers", title: "Layers", text: "A module may import only from the layers below it." },
  { kind: "deny", title: "Dependencies", text: "Deny one module the use of another, whatever the layers allow." },
  { kind: "external", title: "Packages", text: "\"No database client outside data\": keep a package to the modules that may use it." },
  { kind: "cycles", title: "Cycles", text: "Forbid cycles between modules, and see the import that would close one." },
  { kind: "naming", title: "Naming and placement", text: "File naming styles, and where files of a kind belong." },
  { kind: "public", title: "Public API", text: "The entry points other modules may import, so insides stay inside." },
];

const MORE: Array<[IconName, string, string]> = [
  ["file", "Limits", "A maximum file size, and imports that cannot be told from the code, found and reported."],
  ["lock", "Exceptions", "Scoped to a rule and some files, with an owner, a reason and an expiry date. An expired exception fails the check."],
  ["layers", "Organization rules", "One rule set for every repository, taken through an approved pull request, with per-repository overrides that expire."],
  ["eye", "Advisory rules", "Rules in plain words, such as \"services never log personal data\". If you turn it on, Claude reviews each pull request against them and comments. Advice only: it never blocks."],
  ["branch", "API contracts", "List your OpenAPI, protobuf or JSON Schema files. A change that adds passes; one that can break the services using them needs approval of that exact commit, with what breaks spelled out."],
  ["layers", "A map of your services", "Describe your services, the APIs they offer and who uses each one, across every repository. A breaking change names the services it breaks, and your Slack hears about it."],
  ["lock", "Each table has one owner", "Say which service owns each table, topic and bucket. A pull request that writes another service's table, in SQL or through an ORM, publishes to its topic or writes to its bucket fails, and agents can ask who owns what before they write to it."],
  ["chart", "A visual layer editor", "Drag layers into order, or move them from the keyboard, and see which modules sit where before anything is written."],
  ["terminal", "Python and Go too", "Python packages and relative imports, Go modules through go.mod and go.work, by the same rules as TypeScript, JavaScript and Vue."],
  ["bot", "Slack and a weekly email", "New proposals, violations that reach the default branch and exceptions about to run out, in your channel. A weekly digest for whoever wants one."],
  ["cycle", "Fix and preview in bulk", "See what a proposed rule would fail before it is proposed, and point every import that skips a module's entry at it in one pull request."],
  ["shield", "Rules for cloud agents", "A hosted MCP server, so agents that run without the CLI check imports and changes against your rules too."],
];

export default async function HowItWorks() {
  const signedIn = Boolean(await currentUser().catch(() => null));
  return (
    <>
      <PageHero
        label="How it works"
        title={
          <>
            Define once. Feed every agent. <span className="soft-text">Enforce on every change.</span>
          </>
        }
        sub="The platform is where the architecture is defined, approved and watched. The repository is where it lives and where it is enforced, so CI and agents keep working even when the platform is not there."
      >
        <div className="mk-actions center">
          <PrimaryCta signedIn={signedIn} />
        </div>
      </PageHero>

      <section className="mk-section">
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
        <div className="mk-wrap mk-split">
          <SectionHead
            n="02"
            label="Setup"
            title="From sign in to the first enforced rule."
            sub="Without writing a rule by hand. You review everything Voxium proposes before a single file is written."
          />
          <ol className="mk-timeline">
            {SETUP.map(([title, text], i) => (
              <li key={title} data-reveal>
                <span className="n">{String(i + 1).padStart(2, "0")}</span>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="mk-section mk-heat">
        <div className="mk-heat-bg" aria-hidden="true">
          <ShaderCanvas scene="heat" />
        </div>
        <div className="mk-wrap">
          <SectionHead n="03" label="Rules" title="Say what your architecture means." center />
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
        <div className="mk-wrap">
          <SectionHead n="04" label="And the rest" title="Room for the real world." />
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
        <div className="mk-wrap">
          <SectionHead
            n="05"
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

      <CtaBand signedIn={signedIn} />
    </>
  );
}
