/**
 * Which coding agent opened a pull request or merge request, told from what its code host says of it. The signals are tried from the strongest
 * to the weakest, and the first that names an agent wins:
 *
 * 1. author: the account that opened the pull request is the agent's own (copilot-swe-agent[bot], devin-ai-integration[bot]);
 * 2. commit: its commits were written by the agent's account, carry a Co-Authored-By trailer naming it, or say they
 *    were generated with it; when several agents appear, the one in the most commits;
 * 3. branch: the branch name starts with the prefix the agent gives its branches (cursor/, codex/, claude/);
 * 4. body: the description carries the agent's marker ("Generated with Claude Code", a link to the agent's run);
 * 5. bot: the author is some other bot, such as Dependabot or Renovate, which is not a coding agent.
 *
 * Otherwise the pull request is a person's, or nothing says whose it is: "human". Detection only reads names, branch
 * names and text that the pull request carries. It never reads code, and nothing here is proof: anyone can name a
 * branch claude/ or paste a trailer.
 */

export type AgentId = "claude" | "copilot" | "cursor" | "devin" | "codex" | "jules" | "amp" | "aider" | "windsurf" | "amazon-q" | "openhands" | "sweep" | "bot" | "human";
export type AgentSignal = "author" | "commit" | "branch" | "body" | "bot" | "none";

export interface AgentInfo {
  id: AgentId;
  name: string;
}

/** Every agent, in the order the report lists them when they tie. */
export const AGENTS: readonly AgentInfo[] = [
  { id: "claude", name: "Claude Code" },
  { id: "copilot", name: "GitHub Copilot" },
  { id: "cursor", name: "Cursor" },
  { id: "devin", name: "Devin" },
  { id: "codex", name: "OpenAI Codex" },
  { id: "jules", name: "Jules" },
  { id: "amp", name: "Amp" },
  { id: "aider", name: "Aider" },
  { id: "windsurf", name: "Windsurf" },
  { id: "amazon-q", name: "Amazon Q Developer" },
  { id: "openhands", name: "OpenHands" },
  { id: "sweep", name: "Sweep" },
  { id: "bot", name: "Other bots" },
  { id: "human", name: "Human / unknown" },
];

const BY_ID = new Map(AGENTS.map((a) => [a.id, a]));

/** An agent's name for people, or the id itself for one this version does not know (stored by a newer one). */
export function agentName(id: string | null | undefined): string {
  return BY_ID.get((id ?? "human") as AgentId)?.name ?? id ?? "Human / unknown";
}

export function isAgentId(id: unknown): id is AgentId {
  return typeof id === "string" && BY_ID.has(id as AgentId);
}

/** A real coding agent, not a person and not a bot that only bumps versions. */
export function isCodingAgent(id: string | null | undefined): boolean {
  return isAgentId(id) && id !== "human" && id !== "bot";
}

/** The accounts agents open pull requests or write commits with, lower case. */
const LOGINS: Array<[AgentId, string[]]> = [
  ["claude", ["claude[bot]", "claude-code[bot]", "anthropic-claude[bot]"]],
  ["copilot", ["copilot", "copilot-swe-agent[bot]", "copilot-swe-agent", "github-copilot[bot]"]],
  ["cursor", ["cursor[bot]", "cursor-agent[bot]", "cursoragent"]],
  ["devin", ["devin-ai-integration[bot]", "devin-ai[bot]"]],
  ["codex", ["chatgpt-codex-connector[bot]", "openai-codex[bot]", "codex[bot]"]],
  ["jules", ["google-labs-jules[bot]", "jules[bot]"]],
  ["amp", ["amp-agent[bot]", "ampcode[bot]"]],
  ["windsurf", ["windsurf[bot]", "codeium[bot]"]],
  ["amazon-q", ["amazon-q-developer[bot]", "amazon-q[bot]"]],
  ["openhands", ["openhands-agent", "openhands[bot]", "openhands-ai[bot]"]],
  ["sweep", ["sweep-ai[bot]", "sweep[bot]"]],
];

/** What a Co-Authored-By trailer or a commit author names, as a pattern on "Name <email>". */
const COAUTHORS: Array<[AgentId, RegExp]> = [
  ["claude", /noreply@anthropic\.com>|\bclaude (code|opus|sonnet|haiku|fable)\b/i],
  ["copilot", /\bcopilot\b|copilot-swe-agent/i],
  ["cursor", /cursoragent@cursor\.com>|\bcursor agent\b/i],
  ["devin", /devin-ai-integration|\bdevin ai\b/i],
  ["codex", /\bcodex\b/i],
  ["jules", /google-labs-jules/i],
  ["amp", /@ampcode\.com>/i],
  ["aider", /\baider\b|@aider\.chat>/i],
  ["windsurf", /\bwindsurf\b|@codeium\.com>/i],
  ["amazon-q", /\bamazon q\b|amazon-q-developer/i],
  ["openhands", /\bopenhands\b|@all-hands\.dev>/i],
  ["sweep", /sweep-ai|@sweep\.dev>/i],
];

/** Lines an agent puts in the messages of the commits it makes, besides a trailer. */
const COMMIT_MARKERS: Array<[AgentId, RegExp]> = [
  ["claude", /generated with \[?claude code\]?|claude\.(ai|com)\/(code|claude-code)/i],
  ["aider", /^aider: /im],
  ["devin", /app\.devin\.ai\//i],
  ["codex", /chatgpt\.com\/codex\//i],
  ["amp", /ampcode\.com\/threads\//i],
];

/** The prefixes agents give the branches they push. Only a prefix counts: a branch called fix-claude-prompt is anyone's. */
const BRANCHES: Array<[AgentId, RegExp]> = [
  ["claude", /^claude\//i],
  ["copilot", /^copilot\//i],
  ["cursor", /^cursor\//i],
  ["devin", /^devin\//i],
  ["codex", /^codex\//i],
  ["jules", /^jules\//i],
  ["amp", /^amp\//i],
  ["aider", /^aider\//i],
  ["windsurf", /^windsurf\//i],
  ["amazon-q", /^(amazon-q|amazonq)\//i],
  ["openhands", /^openhands\//i],
  ["sweep", /^sweep\//i],
];

/** What agents write into the description of a pull request they open. */
const BODY_MARKERS: Array<[AgentId, RegExp]> = [
  ["claude", /generated with \[?claude code\]?|claude\.(ai|com)\/(code|claude-code)|co-authored-by:\s*claude\b/i],
  ["copilot", /copilot coding agent|start copilot coding agent tips|copilot-swe-agent/i],
  ["cursor", /cursor\.com\/(agents|background-agent)|open in cursor|cursor background agent/i],
  ["devin", /app\.devin\.ai\/sessions\/|link to devin run/i],
  ["codex", /chatgpt\.com\/codex\/tasks\//i],
  ["jules", /jules\.google(\.com)?\//i],
  ["amp", /ampcode\.com\/threads\//i],
  ["aider", /aider\.chat/i],
  ["windsurf", /generated (with|by) windsurf/i],
  ["amazon-q", /amazon q developer/i],
  ["openhands", /openhands-agent|all-hands\.dev/i],
  ["sweep", /sweep\.dev|sweep ai/i],
];

export interface PullSignals {
  /** The login of the GitHub account that opened the pull request. The accounts agents have are known for GitHub only. */
  authorLogin?: string | null;
  /** Whether GitLab or Bitbucket says the author is not a person, such as an access token. */
  bot?: boolean;
  /** The pull request's branch. */
  headRef?: string | null;
  /** The pull request's description. */
  body?: string | null;
  /** Its commits, as far as they could be read. */
  commits?: PullCommit[] | null;
}

export interface PullCommit {
  message: string;
  /** The login GitHub matched the author to. */
  authorLogin?: string | null;
  /** The author as "Name <email>", where the host matches no login. */
  author?: string | null;
}

export interface DetectedAgent {
  agent: AgentId;
  signal: AgentSignal;
}

const first = <T>(table: Array<[AgentId, T]>, test: (v: T) => boolean): AgentId | null => table.find(([, v]) => test(v))?.[0] ?? null;

export function agentFromLogin(login: string | null | undefined): AgentId | null {
  const l = login?.trim().toLowerCase();
  return l ? first(LOGINS, (names) => names.includes(l)) : null;
}

/** The agents one commit names: by its author, its trailers and its markers. */
export function agentsOfCommit(c: PullCommit): Set<AgentId> {
  const out = new Set<AgentId>();
  const byLogin = agentFromLogin(c.authorLogin);
  if (byLogin) out.add(byLogin);
  const byAuthor = c.author ? first(COAUTHORS, (re) => re.test(c.author!)) : null;
  if (byAuthor) out.add(byAuthor);
  for (const m of c.message.matchAll(/^co-authored-by:[ \t]*(.+)$/gim)) {
    const who = first(COAUTHORS, (re) => re.test(m[1]));
    if (who) out.add(who);
  }
  for (const [id, re] of COMMIT_MARKERS) if (re.test(c.message)) out.add(id);
  return out;
}

/** The agent in the most commits; on a tie, the one listed first. */
export function agentFromCommits(commits: PullSignals["commits"]): AgentId | null {
  const counts = new Map<AgentId, number>();
  for (const c of commits ?? []) for (const id of agentsOfCommit(c)) counts.set(id, (counts.get(id) ?? 0) + 1);
  let best: AgentId | null = null;
  for (const a of AGENTS) {
    const n = counts.get(a.id) ?? 0;
    if (n > 0 && (best === null || n > counts.get(best)!)) best = a.id;
  }
  return best;
}

export function agentFromBranch(ref: string | null | undefined): AgentId | null {
  const r = ref?.replace(/^refs\/heads\//, "");
  return r ? first(BRANCHES, (re) => re.test(r)) : null;
}

export function agentFromBody(body: string | null | undefined): AgentId | null {
  return body ? first(BODY_MARKERS, (re) => re.test(body)) : null;
}

/** The agent of a pull request, and the strongest signal that told it. */
export function detectAgent(s: PullSignals): DetectedAgent {
  const tries: Array<[AgentSignal, () => AgentId | null]> = [
    ["author", () => agentFromLogin(s.authorLogin)],
    ["commit", () => agentFromCommits(s.commits)],
    ["branch", () => agentFromBranch(s.headRef)],
    ["body", () => agentFromBody(s.body)],
    ["bot", () => (s.bot || s.authorLogin?.toLowerCase().endsWith("[bot]") ? "bot" : null)],
  ];
  for (const [signal, test] of tries) {
    const agent = test();
    if (agent) return { agent, signal };
  }
  return { agent: "human", signal: "none" };
}

/** True when the author alone settles it, so the commits need not be read. */
export function authorSettles(login: string | null | undefined): boolean {
  return agentFromLogin(login) !== null;
}

/** Words for a signal, for the report's technical details. */
export const SIGNAL_WORDS: Record<AgentSignal, string> = {
  author: "the account that opened the pull request",
  commit: "its commits (author or Co-Authored-By trailer)",
  branch: "the branch name",
  body: "a marker in the description",
  bot: "a bot account",
  none: "nothing",
};
