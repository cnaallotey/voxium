import { Eyebrow, Icon, type IconName, PrimaryCta, SectionHead } from "./marketing";
import { ServiceMap3D } from "./iso-scenes";

/* Sections of the home page that make the case for trying Voxium: how it compares, what it does across services, why it
 * is safe to install, and how to start. Each says only what the product does today. */

type Mark = "yes" | "part" | "no";

const COMPARE: Array<{ row: string; linter: [Mark, string]; reviewer: [Mark, string]; voxium: string }> = [
  {
    row: "Agents know the rules before they write",
    linter: ["no", "Only after the fact, in CI"],
    reviewer: ["no", "It reviews once the code exists"],
    voxium: "CLAUDE.md, AGENTS.md and MCP tools, from the same rules",
  },
  {
    row: "The same answer every time",
    linter: ["yes", "Checked by code"],
    reviewer: ["no", "A model's judgement, run by run"],
    voxium: "Checked by code, with your team's reason on the line",
  },
  {
    row: "Changing the rules needs an approval",
    linter: ["no", "The config can change in the same pull request"],
    reviewer: ["no", "No lasting rules to protect"],
    voxium: "An Owner or Team Leader approves the exact commit",
  },
  {
    row: "Across repositories and services",
    linter: ["no", "One repository at a time"],
    reviewer: ["no", "One diff at a time"],
    voxium: "API contracts, data ownership and calls between services",
  },
  {
    row: "Languages",
    linter: ["part", "Usually one ecosystem"],
    reviewer: ["yes", "Many"],
    voxium: "TypeScript, React, Vue, Svelte, Astro, Python, Go, Java, Kotlin, C#, PHP, Rust, Ruby, Swift and Dart",
  },
  {
    row: "Keeps working without the service",
    linter: ["yes", "Runs in your CI"],
    reviewer: ["no", "Needs the service"],
    voxium: "The CLI checks the rules in your repository, offline",
  },
];

const MARK_ICON: Record<Mark, IconName> = { yes: "check", part: "cycle", no: "x" };
const MARK_TEXT: Record<Mark, string> = { yes: "Yes", part: "Partly", no: "No" };

function Cell({ mark, text, label }: { mark: Mark; text: string; label: string }) {
  return (
    <td data-label={label}>
      <span className={`mk-cmp-mark ${mark}`}>
        <Icon name={MARK_ICON[mark]} size={14} />
        <span className="mk-visually-hidden">{MARK_TEXT[mark]}: </span>
      </span>
      {text}
    </td>
  );
}

export function Compare({ n }: { n: string }) {
  return (
    <section className="mk-section" id="compare">
      <div className="mk-wrap">
        <SectionHead
          n={n}
          label="Why Voxium"
          title="Not another linter. Not another reviewer."
          sub="Import linters and AI reviewers each cover part of the problem. Voxium adds the part that holds: rules agents read before they write, which only a person can change."
          center
        />
        <div className="mk-cmp" data-reveal aria-label="How Voxium compares">
          <table>
            <thead>
              <tr>
                <th scope="col">
                  <span className="mk-visually-hidden">What matters</span>
                </th>
                <th scope="col">Import linters</th>
                <th scope="col">AI code reviewers</th>
                <th scope="col" className="us">
                  Voxium
                </th>
              </tr>
            </thead>
            <tbody>
              {COMPARE.map((c) => (
                <tr key={c.row}>
                  <th scope="row">{c.row}</th>
                  <Cell mark={c.linter[0]} text={c.linter[1]} label="Import linters" />
                  <Cell mark={c.reviewer[0]} text={c.reviewer[1]} label="AI code reviewers" />
                  <td className="us" data-label="Voxium">
                    <span className="mk-cmp-mark yes">
                      <Icon name="check" size={14} />
                      <span className="mk-visually-hidden">Yes: </span>
                    </span>
                    {c.voxium}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mk-note left">Linters and reviewers vary; this compares the usual setup. Voxium works alongside both.</p>
      </div>
    </section>
  );
}

const SERVICE_FEATURES: Array<{ icon: IconName; title: string; text: string; chip: string; tone: string }> = [
  {
    icon: "file",
    title: "API contracts",
    text: "List your OpenAPI, protobuf and JSON Schema files. Adding to one passes. Removing an endpoint or changing a type needs an approval, and the approver sees which services break.",
    chip: "Breaks web, mobile",
    tone: "warn",
  },
  {
    icon: "package",
    title: "Who owns which data",
    text: "Give each table, topic and bucket an owner. Voxium reads the SQL and the ORM calls, such as Prisma, Drizzle, SQLAlchemy and GORM, and fails a write to another service's data.",
    chip: "orders → owned by orders",
    tone: "ok",
  },
  {
    icon: "branch",
    title: "Calls between services",
    text: "Voxium reads URLs, environment variables and your Compose and Kubernetes files, and fails a call to a service the map does not list as used.",
    chip: "web → ledger · Blocked",
    tone: "bad",
  },
];

/** The example system map, in 3D (iso-scenes.tsx). */
export const ServiceMapArt = ServiceMap3D;

export function Services({ n }: { n: string }) {
  return (
    <section className="mk-section" id="services">
      <div className="mk-wrap">
        <SectionHead
          n={n}
          label="Beyond one repository"
          title="Services that keep their promises to each other."
          sub="Describe your services once on the System page. Each repository takes its part through a pull request, and a change that would break another service fails before it merges."
        />
        <div className="mk-svc">
          <ol className="mk-svc-list">
            {SERVICE_FEATURES.map((f) => (
              <li key={f.title} data-reveal>
                <span className="mk-svc-icon">
                  <Icon name={f.icon} size={20} />
                </span>
                <div>
                  <h3>{f.title}</h3>
                  <p>{f.text}</p>
                  <b className={`chip ${f.tone}`}>
                    <i /> {f.chip}
                  </b>
                </div>
              </li>
            ))}
          </ol>
          <div className="mk-art-card mk-svc-card" data-reveal>
            <ServiceMapArt />
            <p className="mk-note">Example system map</p>
          </div>
        </div>
      </div>
    </section>
  );
}

const TRUST: Array<{ icon: IconName; title: string; text: string }> = [
  { icon: "eye", title: "No source code kept", text: "A check reads the repository in memory and keeps only the result: rule ids, counts and the lines that broke a rule." },
  { icon: "branch", title: "Nothing written without a pull request", text: "The setup, new rules and a regenerated CLAUDE.md all arrive as pull requests. Voxium never writes to your default branch." },
  { icon: "shield", title: "Agents propose. People approve.", text: "Approving takes a signed in browser session, so a token, such as an agent's, can suggest a change but never approve one." },
  { icon: "terminal", title: "Works when we are down", text: "The rules live in voxium/architecture.json in your repository, so the CLI keeps enforcing them in CI without our servers." },
];

export function Trust({ n }: { n: string }) {
  return (
    <section className="mk-section" id="trust">
      <div className="mk-wrap">
        <SectionHead n={n} label="Safe to install" title="Your code stays yours. Your team stays in charge.">
          <a className="mk-btn mk-btn-ghost" href="/security">
            How we keep it safe <Icon name="arrow" size={16} />
          </a>
        </SectionHead>
        <div className="mk-trust">
          {TRUST.map((t) => (
            <article key={t.title} data-reveal>
              <span className="mk-svc-icon">
                <Icon name={t.icon} size={20} />
              </span>
              <h3>{t.title}</h3>
              <p>{t.text}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

const STEPS: Array<{ title: string; text: string; panel: string; status: string; tone: string }> = [
  {
    title: "Connect GitHub, GitLab or Bitbucket",
    text: "Sign up with an email address, GitHub, GitLab or Google, then install the Voxium GitHub App on the repositories you choose, or connect a GitLab project or Bitbucket repository.",
    panel: "Voxium GitHub App",
    status: "3 repositories",
    tone: "accent",
  },
  {
    title: "Review the draft",
    text: "Voxium reads your import graph and proposes modules, a layer order and rules, each with how sure it is. Today's violations become a baseline, so day one is green.",
    panel: "12 modules · 4 layers · 6 rules",
    status: "Ready to review",
    tone: "warn",
  },
  {
    title: "Merge the setup pull request",
    text: "The rules, the instructions for your agents and the check arrive as one pull request. Merge it, and every pull request after it is checked.",
    panel: "voxium/rules",
    status: "Passed",
    tone: "ok",
  },
];

export function GetStarted({ n, signedIn }: { n: string; signedIn: boolean }) {
  return (
    <section className="mk-section" id="start">
      <div className="mk-wrap">
        <SectionHead n={n} label="Get started" title="Three steps to your first checked pull request." center />
        <ol className="mk-start-steps">
          {STEPS.map((s, i) => (
            <li key={s.title} data-reveal>
              <Eyebrow n={`Step ${i + 1}`}>{i === 0 ? "A few minutes" : i === 1 ? "You decide" : "Done"}</Eyebrow>
              <h3>{s.title}</h3>
              <p>{s.text}</p>
              <div className="mk-tool-panel">
                <span>{s.panel}</span>
                <b className={`chip ${s.tone}`}>
                  <i /> {s.status}
                </b>
              </div>
            </li>
          ))}
        </ol>
        <div className="mk-start-cta" data-reveal>
          <div>
            <strong>Free on public repositories and one private one.</strong>
            <span>No card needed. Nothing is written to a repository until you merge the setup pull request.</span>
          </div>
          <div className="mk-actions">
            <PrimaryCta signedIn={signedIn} />
            <a className="mk-btn mk-btn-ghost" href="/docs">
              Read the docs
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}

/** The explainer film: what Voxium is and does in under 30 seconds, narrated. It plays only when asked, with its sound. */
export function Explainer() {
  return (
    <figure className="mk-film" data-reveal>
      <video
        controls
        preload="none"
        playsInline
        poster="/video/voxium-explainer.jpg"
        aria-label="Voxium in under 30 seconds: an agent checks the rules before it writes, each pull request is checked on the line that broke a rule, and services keep to the system map."
      >
        <source src="/media/voxium-explainer.mp4" type="video/mp4" />
      </video>
      <figcaption className="mk-note">Voxium in under 30 seconds · with sound</figcaption>
    </figure>
  );
}
