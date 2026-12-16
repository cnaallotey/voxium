import type { AgentReport, AgentRow, Direction } from "@/lib/agent-report";
import { REPORT_WEEKS } from "@/lib/agent-report";
import { agentName, isCodingAgent, SIGNAL_WORDS } from "@/lib/coding-agents";
import { SERIES } from "./chart-colors";
import { RankBars, StackedBars } from "./charts";
import { HintStat } from "./hint-stat";
import { Empty, TableWrap, Tabs } from "./ui";

/**
 * The Coding agents report, for a repository or for an organization: pull requests per agent, how often each broke a
 * rule, the rules each breaks most, and the weeks. `href` is the page's own address, for the links that pick an agent.
 */

const pct = (n: number) => `${Math.round(n * 100)}%`;
const pulls = (n: number) => `${n} ${n === 1 ? "pull request" : "pull requests"}`;
/** Fewer pull requests than this and an agent's rate says little, so it is not named as the one that breaks most. */
const MIN_PRS = 3;

const DIRECTION: Record<Direction, { label: string; tone: string }> = {
  better: { label: "Getting better", tone: "ok" },
  worse: { label: "Getting worse", tone: "bad" },
  steady: { label: "Steady", tone: "" },
  unknown: { label: "Too few to tell", tone: "" },
};

function Trend({ row }: { row: AgentRow }) {
  const d = DIRECTION[row.direction];
  const detail = row.recent === null ? "No pull requests in the last 4 weeks" : `${pct(row.recent)} in the last 4 weeks${row.before === null ? "" : `, ${pct(row.before)} the 4 before`}`;
  return (
    <span className={`badge${d.tone ? ` ${d.tone}` : ""}`} title={detail}>
      {d.label}
    </span>
  );
}

/** The sentence at the top: which agent breaks rules most, and whether it gets better. */
export function reportStory(r: AgentReport): string | null {
  const agents = r.agents.filter((a) => isCodingAgent(a.id));
  if (!agents.length) return null;
  const counted = agents.filter((a) => a.prs >= MIN_PRS);
  if (!counted.length) return `${agents.length === 1 ? agents[0].name : `${agents.length} coding agents`} opened ${r.totals.agentPrs} checked ${r.totals.agentPrs === 1 ? "pull request" : "pull requests"}: too few to say yet.`;
  const worst = [...counted].sort((a, b) => b.rate - a.rate || b.prs - a.prs)[0];
  if (worst.broke === 0) return `No coding agent broke a rule in the last ${REPORT_WEEKS} weeks.`;
  const trend = worst.direction === "better" ? ", and it is getting better" : worst.direction === "worse" ? ", and it is getting worse" : "";
  return `${worst.name} broke a rule in ${pct(worst.rate)} of its pull requests, the most of any coding agent${trend}.`;
}

export function AgentReportView({ report: r, href, selected }: { report: AgentReport; href: string; selected?: string }) {
  if (r.totals.prs === 0) {
    return (
      <Empty>
        No checked pull requests in the last {REPORT_WEEKS} weeks yet. Each pull request Voxium checks from now on is counted under the coding agent that opened
        it, or under Human / unknown.
      </Empty>
    );
  }
  const pick = selected && r.weekly[selected] ? selected : "agents";
  const series = r.weekly[pick];
  const row = r.agents.find((a) => a.id === pick);
  const rules = row ? row.rules : r.rules;
  const pickName = row ? row.name : "All coding agents";
  const pickWho = row ? row.name : "all coding agents";
  const recent = series.slice(-4).reduce((s, w) => ({ prs: s.prs + w.prs, broke: s.broke + w.broke }), { prs: 0, broke: 0 });
  const before = series.slice(-8, -4).reduce((s, w) => ({ prs: s.prs + w.prs, broke: s.broke + w.broke }), { prs: 0, broke: 0 });
  const counted = r.agents.filter((a) => isCodingAgent(a.id) && a.prs >= MIN_PRS);
  const worst = [...counted].sort((a, b) => b.rate - a.rate || b.prs - a.prs)[0];
  const headline = reportStory(r);
  const link = (id: string) => (id === "agents" ? href : `${href}?agent=${encodeURIComponent(id)}`);

  return (
    <>
      {headline && <h2>{headline}</h2>}
      <div className="stats">
        <HintStat
          label={`Pull requests by coding agents, last ${REPORT_WEEKS} weeks`}
          value={`${r.totals.agentPrs} of ${r.totals.prs}`}
          hint="Checked pull requests that a coding agent opened."
        />
        <HintStat
          label="Coding agents' pull requests that broke a rule"
          value={r.totals.agentPrs ? pct(r.totals.agentBroke / r.totals.agentPrs) : "None yet"}
          tone={r.totals.agentBroke ? "bad" : r.totals.agentPrs ? "ok" : undefined}
          hint="At least one new rule break, even if a later push fixed it."
        />
        <HintStat
          label="People's pull requests that broke a rule"
          value={r.totals.humanPrs ? pct(r.totals.humanBroke / r.totals.humanPrs) : "None yet"}
          hint="Human / unknown: no sign of a coding agent."
        />
        <HintStat label="Breaks rules most" value={worst && worst.broke ? worst.name : "No agent yet"} hint={worst && worst.broke ? `${pct(worst.rate)} of ${pulls(worst.prs)}` : `Agents with ${MIN_PRS} or more pull requests.`} />
      </div>

      <section className="card viz-card">
        <h2>Each agent</h2>
        <p className="muted small">
          A pull request counts once, under the agent that opened it. It broke a rule when any check of it found a new rule break.
        </p>
        <TableWrap>
          <table>
            <thead>
              <tr>
                <th>Agent</th>
                <th className="num">Pull requests</th>
                <th className="num">Broke a rule</th>
                <th className="num">Rate</th>
                <th>Last 4 weeks</th>
                <th>Rules broken most</th>
              </tr>
            </thead>
            <tbody>
              {r.agents.map((a) => (
                <tr key={a.id}>
                  <td>
                    <a href={link(a.id)}>{a.name}</a>
                  </td>
                  <td className="num">{a.prs}</td>
                  <td className="num">{a.broke}</td>
                  <td className="num">{pct(a.rate)}</td>
                  <td>
                    <Trend row={a} />
                  </td>
                  <td>
                    {a.rules.length ? (
                      a.rules.slice(0, 3).map((x, i) => (
                        <span key={x.id}>
                          {i > 0 && ", "}
                          <code>{x.id}</code> <span className="muted small">{x.prs}</span>
                        </span>
                      ))
                    ) : (
                      <span className="muted">None</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      </section>

      <Tabs
        label="Agent"
        items={[
          { label: "All coding agents", href: link("agents"), current: pick === "agents" },
          ...r.agents.map((a) => ({ label: a.name, href: link(a.id), current: pick === a.id })),
        ]}
      />

      <section className="card viz-card">
        <h2>{pickName}, each week</h2>
        <p className="muted small">
          {recent.prs === 0
            ? "No pull requests in the last 4 weeks."
            : `${pct(recent.broke / recent.prs)} of ${pulls(recent.prs)} broke a rule in the last 4 weeks${before.prs ? `, against ${pct(before.broke / before.prs)} of ${pulls(before.prs)} in the 4 weeks before` : ""}.`}
        </p>
        <StackedBars
          label={`Pull requests by ${pickWho} each week, those that kept to the rules and those that broke one`}
          labels={r.weeks}
          series={[
            { name: "Kept to the rules", color: SERIES.calm, values: series.map((w) => w.prs - w.broke) },
            { name: "Broke a rule", color: SERIES.alert, values: series.map((w) => w.broke) },
          ]}
        />
      </section>

      <div className="viz-grid-2">
        <section className="card viz-card">
          <h2>Rules {row ? `${row.name} breaks` : "coding agents break"} most</h2>
          <p className="muted small">By how many pull requests broke each rule.</p>
          <RankBars unit="pull requests" items={rules.map((x) => ({ name: x.id, value: x.prs }))} />
        </section>
        <section className="card viz-card">
          <h2>Pull requests per agent</h2>
          <p className="muted small">Checked in the last {REPORT_WEEKS} weeks.</p>
          <RankBars unit="pull requests" color={SERIES.calm} items={r.agents.map((a) => ({ name: a.name, value: a.prs, href: link(a.id), note: `${a.broke} broke a rule` }))} />
        </section>
      </div>

      <details className="viz-table">
        <summary>How Voxium tells the agent</summary>
        <p className="muted small">
          From the pull request, strongest sign first: {SIGNAL_WORDS.author}; {SIGNAL_WORDS.commit}; {SIGNAL_WORDS.branch} (such as <code>cursor/</code>,{" "}
          <code>codex/</code> or <code>claude/</code>); {SIGNAL_WORDS.body} (such as &ldquo;Generated with Claude Code&rdquo;). Other bots, such as Dependabot, count
          as {agentName("bot")}; everything else as {agentName("human")}. Anyone can name a branch or paste a trailer, so treat it as a good guess, not proof.
          Voxium reads names and text only, never the code, and stores only the agent. Pull requests checked before this report existed are not counted. GitLab
          merge requests count as pull requests. On GitLab and Bitbucket the account tells only whether it is a bot, not which agent it is.
        </p>
      </details>
    </>
  );
}
