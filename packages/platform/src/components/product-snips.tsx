/*
 * Small pieces of the product, used as the pictures on the marketing pages in place of illustrations: an agent's call
 * to the Voxium MCP server and its answer, a panel of rule results, and an approval. Lines come in one after another as
 * the piece scrolls into view (CSS in editorial.css). Every value is example data and each piece says so to screen
 * readers.
 */

export type Tone = "ok" | "bad" | "info" | "accent" | "dim";

type Call = { args: string; lines: Array<[string, string, Tone?]>; status: string; tone: Tone };

/** What each MCP tool is asked in the examples, and what it answers. */
const CALLS: Record<string, Call> = {
  get_architecture: {
    args: "",
    lines: [
      ["modules", "ui · services · data · shared"],
      ["layers", "ui > services > data"],
      ["rules", "9 · LAYER01, DENY01, CYCLE01 …"],
      ["exceptions", "1, expires 31 Jan", "dim"],
    ],
    status: "Loaded",
    tone: "info",
  },
  get_rules_for_path: {
    args: '"src/services/billing.ts"',
    lines: [
      ["module", "services"],
      ["may import", "data, shared"],
      ["entry point", "shared/index.ts"],
      ["naming", "kebab-case", "dim"],
    ],
    status: "4 rules apply",
    tone: "info",
  },
  check_import: {
    args: '"services/billing.ts", "ui/Button"',
    lines: [
      ["result", "blocked by LAYER01", "bad"],
      ["why", "services sits below ui"],
      ["instead", "import from services/pricing", "ok"],
    ],
    status: "Blocked",
    tone: "bad",
  },
  check_change: {
    args: "4 planned files",
    lines: [
      ["orders/create.ts", "no violations", "ok"],
      ["orders/index.ts", "no violations", "ok"],
      ["billing/hooks.ts", "no violations", "ok"],
      ["new cycles", "none", "ok"],
    ],
    status: "Passes",
    tone: "ok",
  },
  get_system_context: {
    args: '"table invoices"',
    lines: [
      ["owner", "billing service"],
      ["this service", "orders, may read"],
      ["to change data", "call the billing API", "ok"],
    ],
    status: "Read only",
    tone: "info",
  },
  check_service_call: {
    args: '"BILLING_URL"',
    lines: [
      ["from", "orders"],
      ["to", "billing over HTTP"],
      ["contract", "billing.openapi.yaml", "ok"],
    ],
    status: "Allowed",
    tone: "ok",
  },
  propose_architecture_change: {
    args: '"Allow web → shared/ui"',
    lines: [
      ["proposal", "#14 opened"],
      ["needs", "a Team Leader to approve", "accent"],
      ["agents", "can propose, never approve", "dim"],
    ],
    status: "Waiting for approval",
    tone: "accent",
  },
};

/** An agent's call to one MCP tool, and Voxium's answer. */
export function ToolCall({ name }: { name: string }) {
  const c = CALLS[name];
  if (!c) return null;
  const label = `Example: an agent calls ${name}${c.args ? ` with ${c.args}` : ""} and Voxium answers: ${c.lines.map(([k, v]) => `${k} ${v}`).join("; ")}.`;
  return (
    <div className="snip" role="img" aria-label={label}>
      <div className="snip-bar">
        <span className="snip-src">voxium mcp</span>
        <b className={`chip ${c.tone}`}>
          <i /> {c.status}
        </b>
      </div>
      <p className="snip-req">
        <span className="fn">{name}</span>(<span className="arg">{c.args}</span>)
      </p>
      <ul className="snip-res">
        {c.lines.map(([k, v, tone], i) => (
          <li key={k} className={tone} style={{ ["--i" as string]: i }}>
            <span>{k}</span>
            <b>{v}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

type Row = { a: string; b: string; tone?: Tone; mark?: "+" | "-" };

const PANELS: Record<string, { title: string; chip: [string, Tone]; rows: Row[]; label: string }> = {
  layers: {
    title: "voxium check · PR #482",
    chip: ["1 blocked", "bad"],
    rows: [
      { a: "ui → services", b: "allowed", tone: "ok" },
      { a: "services → data", b: "allowed", tone: "ok" },
      { a: "ui → shared", b: "allowed", tone: "ok" },
      { a: "data → ui", b: "LAYER01", tone: "bad" },
    ],
    label: "Example: the pull request check allows three imports that point down the layers and blocks one, data importing ui, under rule LAYER01.",
  },
  contract: {
    title: "billing.openapi.yaml",
    chip: ["Breaking", "bad"],
    rows: [
      { a: "  amount:", b: "" },
      { a: "type: integer", b: "", mark: "-", tone: "bad" },
      { a: "type: string", b: "", mark: "+", tone: "ok" },
      { a: "Called by orders, payments", b: "owners must approve", tone: "accent" },
    ],
    label: "Example: a change to the billing API contract turns amount from an integer into a string; it breaks the services that call it, so their owners must approve.",
  },
  tables: {
    title: "Owner of table invoices",
    chip: ["billing", "info"],
    rows: [
      { a: "billing", b: "reads and writes", tone: "ok" },
      { a: "orders", b: "reads", tone: "ok" },
      { a: "reports", b: "reads", tone: "ok" },
      { a: "reports", b: "writes · not the owner", tone: "bad" },
    ],
    label: "Example: the billing service owns the invoices table; orders and reports may read it, and a write from reports is blocked because it is not the owner.",
  },
  domains: {
    title: "Channels between domains",
    chip: ["1 blocked", "bad"],
    rows: [
      { a: "catalog → orders", b: "events", tone: "ok" },
      { a: "orders → billing", b: "HTTP", tone: "ok" },
      { a: "billing → ledger", b: "gRPC", tone: "ok" },
      { a: "search → billing", b: "database · not allowed", tone: "bad" },
    ],
    label: "Example: domains talk over events, HTTP and gRPC as allowed; search reading billing's database directly is blocked.",
  },
};

/** A panel of rule results, as the check or the dashboard shows them. */
export function RulePanel({ kind }: { kind: keyof typeof PANELS }) {
  const p = PANELS[kind];
  return (
    <div className="snip snip-panel" role="img" aria-label={p.label}>
      <div className="snip-bar">
        <span className="snip-src">{p.title}</span>
        <b className={`chip ${p.chip[1]}`}>
          <i /> {p.chip[0]}
        </b>
      </div>
      <ul className="snip-res">
        {p.rows.map((r, i) => (
          <li key={`${r.a}${r.b}`} className={`${r.tone ?? ""}${r.mark ? " diff" : ""}`} style={{ ["--i" as string]: i }}>
            <span>
              {r.mark && <em>{r.mark}</em>}
              {r.a}
            </span>
            {r.b && <b>{r.b}</b>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A proposal from an agent, approved by a person for one commit. */
export function ApprovalCard() {
  return (
    <div className="snip snip-approve" role="img" aria-label="Example: proposal 14, allow web to import shared/ui, proposed by an agent, approved by a signed-in Team Leader for commit 4f2a9c1 only.">
      <div className="snip-bar">
        <span className="snip-src">Proposal #14</span>
        <b className="chip ok">
          <i /> Approved
        </b>
      </div>
      <p className="snip-title">Allow web → shared/ui</p>
      <ul className="snip-res">
        <li style={{ ["--i" as string]: 0 }}>
          <span>proposed by</span>
          <b>claude-code · agent</b>
        </li>
        <li style={{ ["--i" as string]: 1 }} className="accent">
          <span>approved by</span>
          <b>Team Leader · signed in</b>
        </li>
        <li style={{ ["--i" as string]: 2 }}>
          <span>applies to</span>
          <b>commit 4f2a9c1 only</b>
        </li>
        <li style={{ ["--i" as string]: 3 }} className="dim">
          <span>tokens</span>
          <b>may propose, never approve</b>
        </li>
      </ul>
    </div>
  );
}
