import { currentUser } from "@/lib/auth";
import { CtaBand, Eyebrow, Icon, PageHero, PrimaryCta, SectionHead, type IconName } from "@/components/marketing";
import { FeltScene, FeltStory } from "@/components/felt";
import { JungleCanopy, JungleDefs, JungleHead } from "@/components/jungle";
import { TileField } from "@/components/marketing-art";
import { ToolCall } from "@/components/product-snips";
import "../home.css";
import "./agents.css";

// The header shows who is signed in, so every page is rendered for its request.
import { pageMeta } from "@/lib/seo";
import { CLI_RELEASE } from "@/lib/cli-release";
export const dynamic = "force-dynamic";

export const metadata = pageMeta({ title: "For coding agents", description: "Give Claude Code, Cursor, Copilot and Codex your architecture before they write: CLAUDE.md, AGENTS.md, Cursor rules and an MCP server that checks imports, changes and calls between services.", path: "/agents", image: "agents" });

const TOOLS: Array<{ name: string; text: string }> = [
  { name: "get_architecture", text: "The whole architecture: modules, layers, rules with their rationale, and exceptions. Every tool works on TypeScript, JavaScript, Vue, Svelte, Astro, Python, Go, Java, Kotlin, C#, PHP, Rust, Ruby, Swift and Dart files." },
  { name: "get_rules_for_path", text: "What applies to the file an agent is about to edit: its module, what it may import, the naming style, where a file like it belongs, and the entry points of the modules it may use." },
  { name: "check_import", text: "Whether one import is allowed and, if not, which rule it breaks and what to import instead." },
  { name: "check_change", text: "The planned contents of the files an agent means to write, checked before it writes them, including cycles the change would add." },
  { name: "get_system_context", text: "The service a file belongs to, the services it may call and the contracts between them, and who owns a table, topic or bucket before the agent writes to it." },
  { name: "check_service_call", text: "Whether a URL, an address such as billing:8080 or an environment variable such as BILLING_URL reaches a service this one may use." },
  { name: "propose_architecture_change", text: "A suggestion to change the rules, an exception or accepting debt, written as a proposal for a Team Leader. Agents can propose; they cannot approve." },
];

/** One example session: what the agent asked Voxium, and what it was told. */
const SESSION: Array<{ tool: string; ask: string; answer: string; tone: "ok" | "bad" | "info" }> = [
  { tool: "get_rules_for_path", ask: "src/ui/OrderPage.tsx", answer: "Module ui. May import services and shared, through services/index.ts, but never data directly.", tone: "info" },
  { tool: "check_import", ask: "src/ui/OrderPage.tsx → src/data/invoices.ts", answer: "Blocked by DEP01: ui never imports data directly. Import invoiceTotal from services/invoices instead.", tone: "bad" },
  { tool: "get_system_context", ask: "table invoices", answer: "Owned by the billing service, not this one. To change its data, call the billing API instead of writing the table.", tone: "info" },
  { tool: "check_change", ask: "2 planned files", answer: "Passes. No new violations, no new cycles.", tone: "ok" },
];

const CONNECT: Array<{ id: string; tab: string; file: string; note: string; code: string }> = [
  {
    id: "claude",
    tab: "Claude Code",
    file: ".mcp.json",
    note: `voxium generate --cli-package ${CLI_RELEASE} writes this file, next to your other servers. The setup pull request writes it too.`,
    code: `{
  "mcpServers": {
    "voxium": { "command": "npx", "args": ["--yes", "${CLI_RELEASE}", "mcp"] }
  }
}`,
  },
  {
    id: "cursor",
    tab: "Cursor",
    file: ".cursor/mcp.json",
    note: "Cursor also reads the rules from .cursor/rules/voxium.mdc, which Voxium keeps up to date.",
    code: `{
  "mcpServers": {
    "voxium": { "command": "npx", "args": ["--yes", "${CLI_RELEASE}", "mcp"] }
  }
}`,
  },
  {
    id: "codex",
    tab: "Codex",
    file: "~/.codex/config.toml",
    note: "Codex reads the rules from AGENTS.md at the start of every session.",
    code: `[mcp_servers.voxium]
command = "npx"
args = ["--yes", "${CLI_RELEASE}", "mcp"]`,
  },
  {
    id: "cloud",
    tab: "Cloud agents",
    file: "MCP client configuration",
    note: "For agents that run without the CLI. Create a repository token with the hosted MCP server allowed, and give it to the agent as a secret.",
    code: `{
  "mcpServers": {
    "voxium": {
      "type": "http",
      "url": "https://voxium.clientra.tech/api/mcp",
      "headers": { "Authorization": "Bearer \${VOXIUM_TOKEN}" }
    }
  }
}`,
  },
];

const GUARDS: Array<{ icon: IconName; title: string; text: string }> = [
  { icon: "shield", title: "Cannot approve", text: "Approving takes a signed in browser session in Voxium. A token, such as an agent's, can propose a change but never approve one." },
  { icon: "lock", title: "Cannot rewrite its instructions", text: "The Voxium block in CLAUDE.md, AGENTS.md and the Cursor rules is protected like the rules: changing it needs approval of that exact commit." },
  { icon: "branch", title: "Cannot loosen its own pull request", text: "A pull request is judged by the rules of the branch it merges into, so editing the rules in the same pull request does not make it pass." },
  { icon: "eye", title: "Cannot hide an import", text: "Imports that hide which module they load are found and reported, and code Voxium cannot read fails the check instead of passing." },
];

const COMMANDS: Array<[string, string]> = [
  ["voxium init", "Infer the architecture, or start from a template, and write it with a baseline and the agent rules."],
  ["voxium check", "Exit 1 on new blocking violations, 2 when some code could not be read. Output for people, JSON and GitHub annotations."],
  ["voxium check --staged", "Check what git has staged, by the rules of the last commit. What the pre-commit hook runs."],
  ["voxium check --changed <ref>", "Only the violations in files changed since a ref and in the files that import them, for quick feedback while working."],
  ["voxium generate", "Regenerate the agent rules, the CI workflow, a GitLab job, a pre-commit hook and dependency-cruiser rules."],
  ["voxium mcp", "Run the MCP server over stdio for Claude Code, Cursor, Codex or any MCP client."],
  ["voxium propose", "Save a proposal in voxium/proposals for the platform to pick up from a pull request."],
  ["voxium report", "Send Voxium which tools agents called through the MCP server, never files or code, so a pull request shows whether its agents checked the rules."],
];

export default async function Agents() {
  const signedIn = Boolean(await currentUser().catch(() => null));
  return (
    <>
      <JungleDefs />
      <PageHero
        label="For agents"
        scene={<FeltScene name="agents" set="jungle" cast={["note", "bit", "vox", "loop", "tag"]} className="mk-page-scene" />}
        title={
          <>
            Give agents the rules <span className="soft-text">before they write.</span>
          </>
        }
        sub="Not after CI fails. Voxium puts the architecture where coding agents look: in the files they read at the start of every session, and in tools they call while they work. Everything runs from the repository, offline."
      >
        <div className="mk-actions center">
          <PrimaryCta signedIn={signedIn} />
          <a className="mk-btn mk-btn-ghost" href="#connect">
            Connect your agent
          </a>
        </div>
      </PageHero>

      <section className="mk-section">
        <JungleCanopy seed={31} fly />
        <div className="mk-wrap mk-split">
          <SectionHead
            n="01"
            label="Agent rules"
            title="In the files agents read."
            sub="CLAUDE.md, AGENTS.md and .cursor/rules/voxium.mdc get a block managed by Voxium: the layers top to bottom, every rule with why it exists, the conventions in words, and, with a system map, the services and data this code may touch. Your own text around it stays yours."
          />
          <div className="mk-terminal" data-reveal role="img" aria-label="Example of the Voxium block in CLAUDE.md">
            <div className="mk-terminal-bar">
              <i />
              <i />
              <i />
              <span>CLAUDE.md</span>
            </div>
            <pre>
              <span className="c">{"<!-- voxium:start -->"}</span>
              {"\n"}
              <span className="h">## Architecture rules (managed by Voxium)</span>
              {"\n\n"}
              <span className="h">### Layers, top to bottom</span>
              {"\n"}1. <span className="s">ui</span> (src/ui/**){"\n"}2. <span className="s">services</span> (src/services/**){"\n"}3.{" "}
              <span className="s">data</span> (src/data/**){"\n\n"}
              <span className="h">### Rules</span>
              {"\n"}* <span className="r">LAYER01</span> [block]: Modules only import{"\n"}
              {"  "}from layers below them.{"\n"}
              {"  "}Why: business logic never depends on{"\n"}
              {"  "}how it is shown.{"\n"}* <span className="r">EXT01</span> [block]: pg only in data.{"\n"}* <span className="r">SYS-DATA</span> [block]: the billing{"\n"}
              {"  "}service owns invoices; write it{"\n"}
              {"  "}only from billing.{"\n\n"}
              <span className="c">{"<!-- voxium:end -->"}</span>
            </pre>
          </div>
        </div>
      </section>

      <section className="mk-section">
        <JungleCanopy seed={32} sparse narrow dart />
        <div className="mk-wrap">
          <SectionHead
            n="02"
            label="A session"
            title="An agent that checks before it writes."
            sub="Asked to show an invoice total on the order page, the agent asks Voxium at each step, and changes course before a single line breaks a rule."
          />
          <div className="mk-session" data-reveal>
            <div className="mk-session-ask">
              <span className="who">You</span>
              <p>Show the invoice total on the order page.</p>
            </div>
            <ol className="mk-session-calls">
              {SESSION.map((s) => (
                <li key={s.tool} className={s.tone}>
                  <div className="call">
                    <code>{s.tool}</code>
                    <span>{s.ask}</span>
                  </div>
                  <p>{s.answer}</p>
                </li>
              ))}
            </ol>
            <div className="mk-session-done">
              <span className="who">Agent</span>
              <p>Added the total through services/invoices. No rule broken, and the invoices table is left to billing.</p>
            </div>
            <div className="mk-session-foot">
              <span className="chip ok">
                <i /> voxium/rules passed
              </span>
              <span className="chip accent">
                <i /> 1 agent session on this branch, and it checked the rules
              </span>
            </div>
          </div>
          <p className="mk-note left">
            Example session. The pull request page shows how many agent sessions on its branch checked the rules, from voxium report. The{" "}
            <a href="/docs/coding-agents-report">Coding agents report</a> shows which agents open pull requests that break your rules, and whether they are
            getting better.
          </p>
        </div>
        <FeltStory name="story-asks" story="asks" className="mk-section-scene" />
      </section>

      <section className="mk-section">
        <JungleCanopy seed={33} narrow fly />
        <div className="mk-wrap">
          <JungleHead left="b" right="c" fly="right">
            <SectionHead n="03" label="MCP server" title="Tools an agent calls while it works." sub="From voxium mcp, working from the rules in the repository, or from the hosted server for agents in the cloud." center />
          </JungleHead>
          <div className="mk-tiles-card" data-reveal>
            <TileField />
          </div>
        </div>
        <div className="mk-rail" tabIndex={0} aria-label="MCP tools, scroll sideways for more" style={{ marginTop: 18 }}>
          {TOOLS.map((t, i) => (
            <article key={t.name} className="mk-tool">
              <div className="mk-tool-art">
                <ToolCall name={t.name} />
              </div>
              <div className="mk-tool-text">
                <Eyebrow n={String(i + 1).padStart(2, "0")}>Tool</Eyebrow>
                <h3>
                  <code>{t.name}</code>
                </h3>
                <p>{t.text}</p>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="mk-section" id="connect">
        <JungleCanopy seed={34} dart />
        <div className="mk-wrap">
          <SectionHead n="04" label="Connect your agent" title="One entry in your agent's settings." sub="The agent rules need nothing: agents read them from the repository. For the tools, add Voxium as an MCP server." />
          <div className="mk-tabs mk-connect" data-reveal>
            {CONNECT.map((c, i) => (
              <input key={c.id} type="radio" name="connect-tab" id={`connect-${i}`} defaultChecked={i === 0} className="mk-tab-input" />
            ))}
            <div className="mk-tab-list" role="presentation">
              {CONNECT.map((c, i) => (
                <label key={c.id} htmlFor={`connect-${i}`}>
                  {c.tab}
                </label>
              ))}
            </div>
            {CONNECT.map((c, i) => (
              <div key={c.id} className={`mk-tab-panel c${i}`}>
                <div className="mk-terminal">
                  <div className="mk-terminal-bar">
                    <i />
                    <i />
                    <i />
                    <span>{c.file}</span>
                  </div>
                  <pre>{c.code}</pre>
                </div>
                <p className="mk-connect-note">{c.note}</p>
              </div>
            ))}
          </div>
          <p className="mk-note left">
            Pinned to the current release, <a href="https://www.npmjs.com/package/voxium">{CLI_RELEASE}</a>. Pin an exact version, never voxium@latest. See the docs for every option.
          </p>
        </div>
      </section>

      <section className="mk-section">
        <JungleCanopy seed={35} sparse narrow />
        <div className="mk-wrap">
          <SectionHead n="05" label="Guardrails" title="What an agent cannot do.">
            <a className="mk-btn mk-btn-ghost" href="/security">
              How we keep it safe <Icon name="arrow" size={16} />
            </a>
          </SectionHead>
          <div className="mk-trust">
            {GUARDS.map((g) => (
              <article key={g.title} data-reveal>
                <span className="mk-svc-icon">
                  <Icon name={g.icon} size={20} />
                </span>
                <h3>{g.title}</h3>
                <p>{g.text}</p>
              </article>
            ))}
          </div>
        </div>
        <FeltStory name="story-proposal" story="proposal" className="mk-section-scene" />
      </section>

      <section className="mk-section">
        <JungleCanopy seed={36} fly />
        <div className="mk-wrap">
          <SectionHead n="06" label="CLI" title="The same checks, from the terminal." />
          <div className="mk-table" data-reveal>
            {COMMANDS.map(([name, text]) => (
              <div key={name}>
                <span className="k">
                  <code>{name}</code>
                </span>
                <span className="v">{text}</span>
              </div>
            ))}
          </div>
          <p className="mk-note left">
            Generated files never run an unpinned package: the CI workflow, the GitLab job, the pre-commit hook and the MCP entry name an exact published version
            of the CLI, or are not written at all.
          </p>
        </div>
      </section>

      <CtaBand signedIn={signedIn} jungle title="Let your agents see the architecture." />
    </>
  );
}
