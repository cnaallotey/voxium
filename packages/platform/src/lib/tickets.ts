import type { DebtGroup } from "@voxium/core";

/*
 * Architecture work as tickets in Jira Cloud or Linear. What a ticket is about is its subject: a group of known issues
 * (the baseline's violations of one rule in one module), or an approved proposal. Each repository has at most one
 * ticket per subject, kept in ticket_links, so nothing here ever makes a second one. This file holds what does not talk
 * to anyone: subjects, what a ticket says, and what a sync has to do. ticket-job.ts carries it out.
 */

export type TrackerKind = "jira" | "linear";

/** The most tickets one click or one run makes, and the most requests one cron run sends to trackers. */
export const MAX_CREATE = 10;
export const MAX_SYNC_REQUESTS = 20;
/** A claim older than this whose run never finished is looked for in the tracker, then given up. */
export const STALE_CLAIM_MS = 30 * 60_000;

const MAX_NAME = 120;
const MAX_TEXT = 4_000;

export const debtSubject = (rule: string, module: string | null) => `debt:${JSON.stringify([rule, module])}`;
export const proposalSubject = (id: number) => `proposal:${id}`;

export type Subject = { kind: "debt"; rule: string; module: string | null } | { kind: "proposal"; id: number };

export function parseSubject(s: string): Subject | null {
  if (s.startsWith("proposal:")) {
    const id = Number(s.slice(9));
    return Number.isSafeInteger(id) && id > 0 ? { kind: "proposal", id } : null;
  }
  if (!s.startsWith("debt:")) return null;
  try {
    const v = JSON.parse(s.slice(5)) as unknown;
    if (Array.isArray(v) && v.length === 2 && typeof v[0] === "string" && (typeof v[1] === "string" || v[1] === null)) return { kind: "debt", rule: v[0], module: v[1] };
  } catch {
    // Not one of ours.
  }
  return null;
}

/**
 * The reference written into a ticket, so that a claim whose run died before it recorded the ticket can find it. Made
 * of the repository and a hash of the subject, so it says nothing about either and fits a Jira label.
 */
export async function ticketRef(repoId: number, subject: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${repoId}\u0000${subject}`)));
  return `voxium-${repoId}-${[...hash.slice(0, 6)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** A name from a repository, made safe for a ticket: no control or bidirectional characters, and not too long. */
export function clean(s: string, max = MAX_NAME): string {
  // eslint-disable-next-line no-control-regex
  const t = s.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, " ").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** Text for Linear's Markdown, so a module or a title cannot make links, images or mentions. */
export const mdText = (s: string) => s.replace(/[\\`*_{}[\]()<>#+!|~@-]/g, (c) => `\\${c}`);

/** What a ticket says, before it is written in a tracker's own format. */
export interface TicketDraft {
  title: string;
  /** Paragraphs of plain text. */
  paragraphs: string[];
  /** Links, each on a line of its own after the paragraphs. */
  links: Array<{ label: string; url: string }>;
  ref: string;
  labels: string[];
}

export interface RepoInfo {
  id: number;
  fullName: string;
  defaultBranch: string;
}

const issues = (n: number) => `${n} known issue${n === 1 ? "" : "s"}`;
const moduleName = (m: string | null) => (m === null ? "files outside the modules" : clean(m));

export function debtTicket(appUrl: string, repo: RepoInfo, group: DebtGroup, ref: string): TicketDraft {
  return {
    title: clean(`Architecture debt: ${group.rule} in ${moduleName(group.module)} (${repo.fullName})`, 250),
    paragraphs: [
      `${issues(group.count)} of the rule ${clean(group.rule)} in ${moduleName(group.module)} of ${clean(repo.fullName)} are accepted as debt in voxium/baseline.json on ${clean(repo.defaultBranch)}.`,
      "Pay them down, then take them out of the baseline. Voxium comments here as they go, and resolves this ticket when none are left.",
    ],
    links: [
      { label: "The debt in Voxium", url: `${appUrl}/repos/${repo.id}/drift` },
      { label: "The rules", url: `${appUrl}/repos/${repo.id}` },
    ],
    ref,
    labels: ["voxium", "architecture-debt", ref],
  };
}

export interface ProposalInfo {
  id: number;
  title: string;
  summary: string;
  rationale: string;
  status: "pending" | "pr_open" | "merged" | "rejected";
  pr_number: number | null;
  decided_by: string | null;
  decided_reason?: string | null;
}

export function proposalTicket(appUrl: string, repo: RepoInfo, p: ProposalInfo, ref: string): TicketDraft {
  const links = [{ label: `Proposal #${p.id} in Voxium`, url: `${appUrl}/repos/${repo.id}/proposals/${p.id}` }];
  if (p.pr_number) links.push({ label: `Pull request #${p.pr_number}`, url: `https://github.com/${repo.fullName}/pull/${p.pr_number}` });
  return {
    title: clean(`Architecture change: ${p.title} (${repo.fullName})`, 250),
    paragraphs: [
      `An approved change to the rules of ${clean(repo.fullName)}${p.decided_by ? `, approved by ${clean(p.decided_by)}` : ""}.`,
      clean(p.summary, MAX_TEXT),
      ...(p.rationale.trim() ? [`Why: ${clean(p.rationale, MAX_TEXT)}`] : []),
      "Voxium resolves this ticket when the change is merged, and says so here if it is turned down.",
    ],
    links,
    ref,
    labels: ["voxium", "architecture-change", ref],
  };
}

/** Atlassian's document format, for a Jira description or comment. Text only goes into text nodes, so nothing in it is markup. */
export interface AdfDoc {
  type: "doc";
  version: 1;
  content: Array<{ type: "paragraph"; content: Array<{ type: "text"; text: string; marks?: Array<{ type: "link"; attrs: { href: string } }> }> }>;
}

export function adf(paragraphs: string[], links: Array<{ label: string; url: string }> = [], ref?: string): AdfDoc {
  const content: AdfDoc["content"] = paragraphs.filter((p) => p).map((p) => ({ type: "paragraph", content: [{ type: "text", text: p }] }));
  for (const l of links) content.push({ type: "paragraph", content: [{ type: "text", text: clean(l.label), marks: [{ type: "link", attrs: { href: l.url } }] }] });
  if (ref) content.push({ type: "paragraph", content: [{ type: "text", text: `Voxium reference: ${ref}` }] });
  return { type: "doc", version: 1, content };
}

/** The fields of Jira's create issue request. */
export function jiraIssue(d: TicketDraft, projectKey: string, issueType: string) {
  return {
    fields: {
      project: { key: projectKey },
      issuetype: { name: issueType },
      summary: d.title,
      description: adf(d.paragraphs, d.links, d.ref),
      labels: d.labels,
    },
  };
}

/** Linear's Markdown for a description or comment. */
export function linearMarkdown(paragraphs: string[], links: Array<{ label: string; url: string }> = [], ref?: string): string {
  const out = paragraphs.filter((p) => p).map(mdText);
  for (const l of links) out.push(`[${mdText(clean(l.label))}](${l.url.replace(/[()\s]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0").toUpperCase()}`)})`);
  // The reference is ours, letters, digits and hyphens, and is looked for as it is written.
  if (ref) out.push(`Voxium reference: ${ref.replace(/[^a-z0-9-]/g, "")}`);
  return out.join("\n\n");
}

export function linearIssue(d: TicketDraft, teamId: string) {
  return { teamId, title: d.title, description: linearMarkdown(d.paragraphs, d.links, d.ref) };
}

/** A ticket Voxium made or is making, as ticket_links keeps it. */
export interface LinkState {
  id: number;
  subject: string;
  state: "creating" | "open" | "resolved";
  last_count: number | null;
}

export type DebtAction =
  | { kind: "create"; group: DebtGroup }
  /** Fewer known issues than last time: say how many are left. */
  | { kind: "progress"; linkId: number; before: number; now: number }
  /** More than last time: only remembered, so the next drop is measured from here. */
  | { kind: "count"; linkId: number; now: number }
  /** None left: the ticket is resolved. */
  | { kind: "resolve"; linkId: number; before: number | null }
  /** Debt that was paid is back: said on the ticket, which counts as open again. */
  | { kind: "reopen"; linkId: number; now: number };

/**
 * What to do about a repository's debt tickets, from the debt of its newest complete snapshot. Without a debt list (an
 * older or cut snapshot, or one with code it could not read) nothing is done: no ticket is resolved on a guess. A claim
 * still being made is left to its run.
 */
export function planDebt(debt: DebtGroup[] | undefined | null, links: LinkState[], opts: { create: boolean; max?: number }): DebtAction[] {
  if (!Array.isArray(debt)) return [];
  const bySubject = new Map(links.filter((l) => l.subject.startsWith("debt:")).map((l) => [l.subject, l]));
  const seen = new Set<string>();
  const out: DebtAction[] = [];
  let creates = 0;
  // The largest debt first, so that a capped run makes the tickets that matter most.
  for (const group of [...debt].filter((g) => g.count > 0).sort((a, b) => b.count - a.count)) {
    const subject = debtSubject(group.rule, group.module);
    seen.add(subject);
    const link = bySubject.get(subject);
    if (!link) {
      if (opts.create && creates < (opts.max ?? MAX_CREATE)) {
        out.push({ kind: "create", group });
        creates++;
      }
      continue;
    }
    if (link.state === "creating") continue;
    if (link.state === "resolved") out.push({ kind: "reopen", linkId: link.id, now: group.count });
    else if (link.last_count === null || group.count > link.last_count) out.push({ kind: "count", linkId: link.id, now: group.count });
    else if (group.count < link.last_count) out.push({ kind: "progress", linkId: link.id, before: link.last_count, now: group.count });
  }
  for (const link of bySubject.values()) if (link.state === "open" && !seen.has(link.subject)) out.push({ kind: "resolve", linkId: link.id, before: link.last_count });
  return out;
}

export type ProposalAction =
  | { kind: "create"; proposal: ProposalInfo }
  | { kind: "resolve"; linkId: number; proposalId: number; outcome: "merged" | "rejected"; reason: string | null };

/**
 * What to do about a repository's proposal tickets. A proposal gets one once approved, while its pull request is open;
 * the ticket is resolved when the change is merged or turned down. Only proposals the caller passes are made tickets
 * for, so automatic runs can leave those from before they were turned on.
 */
export function planProposals(proposals: ProposalInfo[], links: LinkState[], opts: { create: boolean; max?: number }): ProposalAction[] {
  const bySubject = new Map(links.filter((l) => l.subject.startsWith("proposal:")).map((l) => [l.subject, l]));
  const out: ProposalAction[] = [];
  let creates = 0;
  for (const p of proposals) {
    const link = bySubject.get(proposalSubject(p.id));
    if (!link) {
      if (opts.create && p.status === "pr_open" && creates < (opts.max ?? MAX_CREATE)) {
        out.push({ kind: "create", proposal: p });
        creates++;
      }
      continue;
    }
    if (link.state === "open" && (p.status === "merged" || p.status === "rejected")) {
      out.push({ kind: "resolve", linkId: link.id, proposalId: p.id, outcome: p.status, reason: p.status === "rejected" ? (p.decided_reason ?? null) : null });
    }
  }
  return out;
}

/** What Voxium says on a ticket for each action. */
export function actionComment(a: DebtAction | ProposalAction): string | null {
  switch (a.kind) {
    case "progress":
      return `${a.before - a.now} of ${issues(a.before)} paid down. ${issues(a.now)} left.`;
    case "reopen":
      return `This debt is back: ${issues(a.now)} in the baseline again.`;
    case "resolve":
      if ("outcome" in a) return a.outcome === "merged" ? "The change to the rules was merged. Resolved by Voxium." : `The change was turned down${a.reason ? `: ${clean(a.reason, 500)}` : "."} Resolved by Voxium.`;
      return "All of these known issues are paid down: none is left in the baseline. Resolved by Voxium.";
    default:
      return null;
  }
}

/** Jira's transition that takes an issue to a status in the Done category, if it has one. */
export function doneTransition(transitions: Array<{ id: string; to?: { statusCategory?: { key?: string } } }>): string | null {
  return transitions.find((t) => t.to?.statusCategory?.key === "done")?.id ?? null;
}

/** Linear's first completed state of a team, by its place in the workflow. */
export function completedState(states: Array<{ id: string; type: string; position: number }>): string | null {
  return [...states].filter((s) => s.type === "completed").sort((a, b) => a.position - b.position)[0]?.id ?? null;
}

/** A Jira Cloud site: only Atlassian's own host, so the server never sends a token anywhere else. */
export function jiraSite(input: string): string | null {
  const m = /^(?:https:\/\/)?([a-z0-9][a-z0-9-]{0,62})\.atlassian\.net\/?$/i.exec(input.trim());
  return m ? `https://${m[1].toLowerCase()}.atlassian.net` : null;
}

export const isJiraKey = (s: string) => /^[A-Z][A-Z0-9_]{0,19}$/.test(s);
export const isLinearKey = (s: string) => /^[A-Za-z0-9]{1,10}$/.test(s);
/** Jira API tokens and Linear personal API keys, roughly: printable, without spaces, of a sane length. */
export const isTrackerToken = (s: string) => /^[\x21-\x7e]{20,300}$/.test(s);
export const isEmail = (s: string) => /^[^\s@<>()",;:]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,}$/.test(s);
