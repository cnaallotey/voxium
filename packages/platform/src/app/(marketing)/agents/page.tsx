import { currentUser } from "@/lib/auth";
import { CtaBand, Eyebrow, PageHero, PrimaryCta, SectionHead } from "@/components/marketing";
import { TileField, ToolObject } from "@/components/marketing-art";

// The header shows who is signed in, so every page is rendered for its request.
import { pageMeta } from "@/lib/seo";
export const dynamic = "force-dynamic";

export const metadata = pageMeta({ title: "For coding agents", description: "Give Claude Code, Cursor, Copilot and Codex your architecture before they write: CLAUDE.md, AGENTS.md, Cursor rules and an MCP server that checks imports and changes.", path: "/agents", image: "agents" });

const TOOLS: Array<{ kind: "cube" | "orb" | "ring" | "prism"; name: string; text: string }> = [
  { kind: "cube", name: "get_architecture", text: "The whole architecture: modules, layers, rules with their rationale, and exceptions. Every tool works on TypeScript, JavaScript, Vue, Python and Go files, from the CLI or, for agents in the cloud, from the hosted MCP server." },
  { kind: "orb", name: "get_rules_for_path", text: "What applies to the file an agent is about to edit: its module, what it may import, the naming style, where a file like it belongs, and the entry points of the modules it may use." },
  { kind: "ring", name: "check_import", text: "Whether one import is allowed and, if not, which rule it breaks and what to import instead." },
  { kind: "cube", name: "check_change", text: "The planned contents of the files an agent means to write, checked before it writes them, including cycles the change would add." },
  { kind: "prism", name: "propose_architecture_change", text: "A suggestion to change the rules, an exception or accepting debt, written as a proposal for a Team Leader. Agents can propose; they cannot approve." },
];

const COMMANDS: Array<[string, string]> = [
  ["voxium init", "Infer the architecture, or start from a template, and write it with a baseline and the agent rules."],
  ["voxium check", "Exit 1 on new blocking violations, 2 when some code could not be read. Output for people, JSON and GitHub annotations."],
  ["voxium check --staged", "Check what git has staged, by the rules of the last commit. What the pre-commit hook runs."],
  ["voxium check --changed <ref>", "Only the violations in files changed since a ref and in the files that import them, for quick feedback while working."],
  ["voxium generate", "Regenerate the agent rules, the CI workflow, a GitLab job, a pre-commit hook and dependency-cruiser rules."],
  ["voxium mcp", "Run the MCP server over stdio for Claude Code, Cursor or any MCP client."],
  ["voxium propose", "Save a proposal in voxium/proposals for the platform to pick up from a pull request."],
  ["voxium report", "Send Voxium which tools agents called through the MCP server, never files or code, so a pull request shows whether its agents checked the rules."],
];

export default async function Agents() {
  const signedIn = Boolean(await currentUser().catch(() => null));
  return (
    <>
      <PageHero
        label="For agents"
        title={
          <>
            Give agents the rules <span className="soft-text">before they write.</span>
          </>
        }
        sub="Not after CI fails. Voxium puts the architecture where coding agents look: in the files they read at the start of every session, and in tools they call while they work. Everything runs from the repository, offline."
      >
        <div className="mk-actions center">
          <PrimaryCta signedIn={signedIn} />
        </div>
      </PageHero>

      <section className="mk-section">
        <div className="mk-wrap mk-split">
          <SectionHead
            n="01"
            label="Agent rules"
            title="In the files agents read."
            sub="CLAUDE.md, AGENTS.md and .cursor/rules/voxium.mdc get a block managed by Voxium: the layers top to bottom, every rule with why it exists, the conventions in words. Your own text around it stays yours. The block is protected like the rules, so an agent cannot rewrite its own instructions."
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
              {"  "}how it is shown.{"\n"}* <span className="r">EXT01</span> [block]: pg only in data.{"\n\n"}
              <span className="c">{"<!-- voxium:end -->"}</span>
            </pre>
          </div>
        </div>
      </section>

      <section className="mk-section">
        <div className="mk-wrap">
          <SectionHead n="02" label="MCP server" title="Tools an agent calls while it works." sub="From voxium mcp, working from the rules in the repository." center />
          <div className="mk-tiles-card" data-reveal>
            <TileField />
          </div>
        </div>
        <div className="mk-rail" tabIndex={0} aria-label="MCP tools, scroll sideways for more" style={{ marginTop: 18 }}>
          {TOOLS.map((t, i) => (
            <article key={t.name} className="mk-tool">
              <div className="mk-tool-art">
                <ToolObject kind={t.kind} />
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

      <section className="mk-section">
        <div className="mk-wrap">
          <SectionHead n="03" label="CLI" title="The same checks, from the terminal." />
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

      <CtaBand signedIn={signedIn} title="Let your agents see the architecture." />
    </>
  );
}
