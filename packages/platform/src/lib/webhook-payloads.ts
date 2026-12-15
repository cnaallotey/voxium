import type { StoredOutcome } from "./analysis-types";
import { publicName } from "./accounts";

/**
 * What outgoing webhooks and the public API say, in one shape for both: names, counts and links. Never a line of code,
 * and never the message of a violation, which can quote one.
 */

export const WEBHOOK_EVENTS = {
  "check.finished": "A pull request check finished",
  "violations.new": "New violations reached the default branch",
  "proposal.opened": "A proposal was opened",
  "proposal.approved": "A proposal was approved",
  "proposal.rejected": "A proposal was rejected",
  "rules.changed": "A rule change was merged",
  "exception.expiring": "An exception is about to expire",
} as const;
export type WebhookEvent = keyof typeof WEBHOOK_EVENTS;
/** Sent only by the "Send a test" button. */
export const TEST_EVENT = "ping";

export const isWebhookEvent = (s: string): s is WebhookEvent => Object.hasOwn(WEBHOOK_EVENTS, s);

export type RepoHost = "github" | "gitlab" | "bitbucket";
const REF: Record<RepoHost, string> = { github: "gh", gitlab: "gl", bitbucket: "bb" };
const PAGE: Record<RepoHost, string> = { github: "repos", gitlab: "gitlab", bitbucket: "bitbucket" };

/** A repository's id outside Voxium, such as gh_12: the three hosts are numbered apart. */
export const repoRef = (host: RepoHost, id: number) => `${REF[host]}_${id}`;
export function parseRepoRef(ref: string): { host: RepoHost; id: number } | null {
  const m = /^(gh|gl|bb)_([1-9]\d{0,11})$/.exec(ref);
  return m ? { host: (Object.keys(REF) as RepoHost[]).find((h) => REF[h] === m[1])!, id: Number(m[2]) } : null;
}
export const repoPage = (appUrl: string, host: RepoHost, id: number) => `${appUrl}/${PAGE[host]}/${id}`;

export interface RepoInEvent {
  host: RepoHost;
  id: number;
  name: string;
}
export const repositoryData = (r: RepoInEvent) => ({ id: repoRef(r.host, r.id), host: r.host, name: r.name });

/** The most violations, changes and exceptions one event lists; its counts are always of all of them. */
export const MAX_LISTED = 50;

export const violationData = (v: { ruleId: string; severity: string; file: string; line?: number }) => ({ rule: v.ruleId, severity: v.severity, file: v.file, line: v.line ?? null });

export interface CheckFacts {
  number: number;
  commit: string;
  outcome: Pick<StoredOutcome, "state" | "newViolations" | "warningCount" | "warnings" | "baselineCount" | "approvedBy" | "complete">;
}

/** The result of a check, without its violations. */
export const checkCounts = ({ number, commit, outcome }: CheckFacts) => ({
  pull_request: number,
  commit,
  result: outcome.state,
  new_violations: outcome.newViolations.length,
  new_warnings: outcome.warningCount ?? outcome.warnings?.length ?? 0,
  known_issues: outcome.baselineCount,
  rule_change_approved_by: outcome.approvedBy,
  complete: outcome.complete,
});

export const checkData = (repo: RepoInEvent, check: CheckFacts, target: string, url: string) => ({
  repository: repositoryData(repo),
  check: { ...checkCounts(check), target_branch: target, violations: check.outcome.newViolations.slice(0, MAX_LISTED).map(violationData), url },
});

export const newViolationsData = (repo: RepoInEvent, v: { branch: string; commit: string; count: number; before: number; rules: Array<{ id: string; new: number }> }, url: string) => ({
  repository: repositoryData(repo),
  branch: v.branch,
  commit: v.commit,
  new_violations: v.count,
  previous_new_violations: v.before,
  rules: v.rules.filter((r) => r.new > 0).slice(0, MAX_LISTED).map((r) => ({ rule: r.id, new_violations: r.new })),
  url,
});

/** A person as others may see them: a login that is an email address is cut to its first part. */
export const person = (login: string | null | undefined) => (login ? publicName({ login }) : null);

export const proposalData = (repo: RepoInEvent, p: { id: number; title: string; requested_by: string | null; decided_by?: string | null; pull_request?: number | null }, appUrl: string) => ({
  repository: repositoryData(repo),
  proposal: {
    id: p.id,
    title: p.title,
    requested_by: person(p.requested_by),
    decided_by: person(p.decided_by),
    pull_request: p.pull_request ?? null,
    url: `${repoPage(appUrl, repo.host, repo.id)}/proposals/${p.id}`,
  },
});

export const rulesChangedData = (repo: RepoInEvent, d: { number: number; kind: string; commit: string; changes: string[]; approved_by: string | null; merged_by: string | null }, url: string) => ({
  repository: repositoryData(repo),
  decision: { pull_request: d.number, kind: d.kind, commit: d.commit, changes: d.changes.slice(0, MAX_LISTED), approved_by: person(d.approved_by), merged_by: person(d.merged_by), url },
});

export const expiringData = (repo: RepoInEvent, items: Array<{ kind: "exception" | "override"; rule: string; file?: string; expires: string }>, url: string) => ({
  repository: repositoryData(repo),
  expiring: items.slice(0, MAX_LISTED).map((e) => ({ kind: e.kind, rule: e.rule, file: e.file ?? null, expires: e.expires })),
  url,
});
