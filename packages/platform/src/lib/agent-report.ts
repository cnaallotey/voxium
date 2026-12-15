import { weekOf } from "./analytics";
import { AGENTS, agentName, isCodingAgent } from "./coding-agents";
import type { D1Database } from "./d1";
import { HOST_TABLES, type Host } from "./host-snapshots";

/**
 * The Coding agents report: which coding agents open pull requests that break which rules, how often, and whether that
 * gets better. It reads only the checks Voxium stores already, each with the agent told when it was stored
 * (coding-agents.ts); checks stored before that have no agent and are left out.
 *
 * A pull request counts once, in the week it was first checked within the window, as the agent of its newest check. It
 * broke a rule when any of its checks found a new violation, even if a later push fixed it: the question is what the
 * agent wrote, not what was merged. Its rules are those of every such violation, each counted once a pull request.
 */

export const REPORT_WEEKS = 12;
/** The two spans whose rates say whether an agent is getting better: the newest four weeks against the four before. */
const SPAN_WEEKS = 4;
/** Fewer pull requests than this in either span is too few to say. */
const MIN_PRS = 3;
/** A change in rate smaller than this is no change. */
const STEADY = 0.05;
const TOP_RULES = 5;

export interface CheckRow {
  /** Where the repository is, when not on GitHub: each host's repositories are numbered by themselves. */
  host?: Host;
  repo_id: number;
  pr_number: number;
  agent: string;
  created_at: string;
  new_violations: number;
  /** The rule ids of the check's new violations, as a JSON array. */
  rules: string | null;
}

export type Direction = "better" | "worse" | "steady" | "unknown";

export interface AgentRow {
  id: string;
  name: string;
  prs: number;
  broke: number;
  rate: number;
  /** The rule ids this agent's pull requests broke, by how many pull requests broke each, most first. */
  rules: Array<{ id: string; prs: number }>;
  /** The rate in the newest four weeks and the four before, null without pull requests. */
  recent: number | null;
  before: number | null;
  direction: Direction;
}

export interface AgentReport {
  /** The Monday of each week of the window, oldest first. */
  weeks: string[];
  agents: AgentRow[];
  /** Pull requests a week, for every agent and for all coding agents together ("agents"), oldest first. */
  weekly: Record<string, Array<{ prs: number; broke: number }>>;
  totals: { prs: number; agentPrs: number; agentBroke: number; humanPrs: number; humanBroke: number };
  /** Rules broken most by coding agents together. */
  rules: Array<{ id: string; prs: number }>;
}

const day = (d: Date) => d.toISOString().slice(0, 10);

function parseRules(json: string | null): string[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v.filter((r): r is string => typeof r === "string" && r.length > 0) : [];
  } catch {
    return [];
  }
}

const rate = (broke: number, prs: number) => (prs ? broke / prs : 0);

function direction(recent: { prs: number; broke: number }, before: { prs: number; broke: number }): Direction {
  if (recent.prs < MIN_PRS || before.prs < MIN_PRS) return "unknown";
  const d = rate(recent.broke, recent.prs) - rate(before.broke, before.prs);
  return d <= -STEADY ? "better" : d >= STEADY ? "worse" : "steady";
}

const group = (id: string) => (isCodingAgent(id) ? 0 : id === "bot" ? 1 : 2);

const ranked = (m: Map<string, number>, top: number) =>
  [...m.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, top)
    .map(([id, prs]) => ({ id, prs }));

/** The report from the checks of a window. Pure, so that it is tested without a database. */
export function buildAgentReport(rows: CheckRow[], now: Date, weeksBack = REPORT_WEEKS): AgentReport {
  const weeks = Array.from({ length: weeksBack }, (_, i) => weekOf(day(new Date(now.getTime() + (i - weeksBack + 1) * 7 * 86_400_000))));
  const weekIndex = new Map(weeks.map((w, i) => [w, i]));

  // Each pull request: the agent of its newest check, the week of its first, whether any broke a rule, and which.
  const pulls = new Map<string, { agent: string; newest: string; first: string; broke: boolean; rules: Set<string> }>();
  for (const r of rows) {
    if (!weekIndex.has(weekOf(r.created_at))) continue;
    const key = `${r.host ?? "github"}:${r.repo_id}:${r.pr_number}`;
    const p = pulls.get(key) ?? { agent: r.agent, newest: r.created_at, first: r.created_at, broke: false, rules: new Set<string>() };
    if (r.created_at >= p.newest) {
      p.newest = r.created_at;
      p.agent = r.agent;
    }
    if (r.created_at < p.first) p.first = r.created_at;
    if (r.new_violations > 0) p.broke = true;
    for (const id of parseRules(r.rules)) p.rules.add(id);
    pulls.set(key, p);
  }

  const empty = () => weeks.map(() => ({ prs: 0, broke: 0 }));
  const weekly: AgentReport["weekly"] = { agents: empty() };
  const byAgent = new Map<string, { prs: number; broke: number; rules: Map<string, number> }>();
  const agentRules = new Map<string, number>();
  const totals = { prs: 0, agentPrs: 0, agentBroke: 0, humanPrs: 0, humanBroke: 0 };
  for (const p of pulls.values()) {
    const w = weekIndex.get(weekOf(p.first))!;
    const a = byAgent.get(p.agent) ?? { prs: 0, broke: 0, rules: new Map<string, number>() };
    a.prs++;
    if (p.broke) a.broke++;
    for (const id of p.rules) a.rules.set(id, (a.rules.get(id) ?? 0) + 1);
    byAgent.set(p.agent, a);
    (weekly[p.agent] ??= empty())[w].prs++;
    if (p.broke) weekly[p.agent][w].broke++;
    totals.prs++;
    if (isCodingAgent(p.agent)) {
      totals.agentPrs++;
      if (p.broke) totals.agentBroke++;
      weekly.agents[w].prs++;
      if (p.broke) weekly.agents[w].broke++;
      for (const id of p.rules) agentRules.set(id, (agentRules.get(id) ?? 0) + 1);
    } else if (p.agent === "human") {
      totals.humanPrs++;
      if (p.broke) totals.humanBroke++;
    }
  }

  const span = (series: Array<{ prs: number; broke: number }>, from: number, to: number) =>
    series.slice(Math.max(0, from), to).reduce((s, x) => ({ prs: s.prs + x.prs, broke: s.broke + x.broke }), { prs: 0, broke: 0 });
  const order = new Map(AGENTS.map((a, i) => [a.id as string, i]));
  const agents: AgentRow[] = [...byAgent.entries()]
    .map(([id, a]) => {
      const recent = span(weekly[id], weeks.length - SPAN_WEEKS, weeks.length);
      const before = span(weekly[id], weeks.length - 2 * SPAN_WEEKS, weeks.length - SPAN_WEEKS);
      return {
        id,
        name: agentName(id),
        prs: a.prs,
        broke: a.broke,
        rate: rate(a.broke, a.prs),
        rules: ranked(a.rules, TOP_RULES),
        recent: recent.prs ? rate(recent.broke, recent.prs) : null,
        before: before.prs ? rate(before.broke, before.prs) : null,
        direction: direction(recent, before),
      };
    })
    // Coding agents first, by how many pull requests they opened, then bots, then people.
    .sort((x, y) => group(x.id) - group(y.id) || y.prs - x.prs || (order.get(x.id) ?? 99) - (order.get(y.id) ?? 99));

  return { weeks, agents, weekly, totals, rules: ranked(agentRules, 8) };
}

const windowStart = (now: Date, weeksBack: number) => `${weekOf(day(new Date(now.getTime() - (weeksBack - 1) * 7 * 86_400_000)))} 00:00:00`;

/**
 * The checks of pull requests in some repositories since the window began, with only the rule ids of their new
 * violations read out of the stored outcome. Ids go in as one JSON array, as in analytics.ts, for D1's limit on
 * bound parameters.
 */
export async function readAgentChecks(db: D1Database, repoIds: number[], now: Date, weeksBack = REPORT_WEEKS): Promise<CheckRow[]> {
  if (!repoIds.length) return [];
  return (
    await db
      .prepare(
        `SELECT a.repo_id, a.pr_number, a.agent, a.created_at, a.new_violations,
           (SELECT json_group_array(DISTINCT json_extract(v.value, '$.ruleId')) FROM json_each(a.summary_json, '$.newViolations') v) AS rules
         FROM analyses a
         WHERE a.repo_id IN (SELECT value FROM json_each(?)) AND a.created_at >= ? AND a.kind = 'pr_check'
           AND a.agent IS NOT NULL AND a.pr_number IS NOT NULL`,
      )
      .bind(JSON.stringify(repoIds), windowStart(now, weeksBack))
      .all<CheckRow>()
  ).results;
}

/** The same, of the merge requests of GitLab projects or the pull requests of Bitbucket repositories. */
export async function readHostAgentChecks(db: D1Database, host: Host, ids: number[], now: Date, weeksBack = REPORT_WEEKS): Promise<CheckRow[]> {
  if (!ids.length) return [];
  const t = HOST_TABLES[host];
  const rows = (
    await db
      .prepare(
        `SELECT c.${t.owner} AS repo_id, c.${t.number} AS pr_number, c.agent, c.created_at,
           COALESCE(json_array_length(c.summary_json, '$.newViolations'), 0) AS new_violations,
           (SELECT json_group_array(DISTINCT json_extract(v.value, '$.ruleId')) FROM json_each(c.summary_json, '$.newViolations') v) AS rules
         FROM ${t.checks} c
         WHERE c.${t.owner} IN (SELECT value FROM json_each(?)) AND c.created_at >= ? AND c.agent IS NOT NULL`,
      )
      .bind(JSON.stringify(ids), windowStart(now, weeksBack))
      .all<CheckRow>()
  ).results;
  return rows.map((r) => ({ ...r, host }));
}

/** The report for some repositories, with GitLab projects and Bitbucket repositories where the person may see them. */
export async function agentReport(db: D1Database, repoIds: number[], now = new Date(), hosts: Partial<Record<Host, number[]>> = {}): Promise<AgentReport> {
  const rows = [
    ...(await readAgentChecks(db, repoIds, now)),
    ...(await readHostAgentChecks(db, "gitlab", hosts.gitlab ?? [], now)),
    ...(await readHostAgentChecks(db, "bitbucket", hosts.bitbucket ?? [], now)),
  ];
  return buildAgentReport(rows, now);
}
