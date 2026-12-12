import type { Env } from "./env";
import { openText } from "./notify";
import { snapshotData } from "./snapshot-view";
import { audit, getRepo, listProposals, newestSnapshots } from "./store";
import { trackerClient, type Fetch, type TrackerClient } from "./ticket-clients";
import { claimLink, dropClaim, fillLink, getTarget, getTracker, listLinks, markSynced, reposToSync, setLinkState, staleClaims, type LinkRow, type TrackerRow } from "./ticket-store";
import {
  actionComment,
  debtSubject,
  debtTicket,
  MAX_SYNC_REQUESTS,
  planDebt,
  planProposals,
  proposalSubject,
  proposalTicket,
  STALE_CLAIM_MS,
  ticketRef,
  type DebtAction,
  type ProposalAction,
  type ProposalInfo,
  type RepoInfo,
} from "./tickets";

/*
 * Making and following a repository's tickets. A click makes tickets for its known issues and approved proposals; the
 * hourly run does the same for repositories that turned that on, and for every repository with tickets it comments as
 * debt is paid down and resolves what is done. Each run sends a bounded number of requests to trackers, within the
 * Workers free plan; what it does not reach waits for the next run. Nothing here throws: failures are counted.
 */

export type TicketEnv = Pick<Env, "DB" | "APP_URL" | "SESSION_SECRET">;

export interface TicketRun {
  created: number;
  commented: number;
  resolved: number;
  failed: number;
  /** Why nothing was done, when nothing could be. */
  skipped: string | null;
  /** Some actions were left for a later run, to stay within the requests a run may send. */
  more: boolean;
  /** The newest analysis of the main branch has no debt to read: it is missing, incomplete or from before tickets. */
  noDebt: boolean;
  /** Requests sent to trackers. */
  requests: number;
}

export interface RunOptions {
  /** true: make tickets now (a click). "auto": only what the repository asked to be made on its own. false: only follow tickets made. */
  create: boolean | "auto";
  userId: number | null;
  now?: Date;
  maxRequests?: number;
  fetch?: Fetch;
}

const sqlTime = (d: Date) => d.toISOString().replace("T", " ").slice(0, 19);
/** The most requests one action can take: a comment, the transitions, and the move. */
const ACTION_COST = 3;

/** A client for a tracker of the organization, its credential opened. Null when it cannot be. */
async function clientFor(env: TicketEnv, tracker: TrackerRow | null, f?: Fetch): Promise<TrackerClient | null> {
  if (!tracker) return null;
  const token = await openText(env.SESSION_SECRET, tracker.token_enc, tracker.kind);
  return token ? trackerClient({ kind: tracker.kind, site: tracker.site, account: tracker.account, token }, f) : null;
}

/** Make and follow one repository's tickets. */
export async function runRepoTickets(env: TicketEnv, repoId: number, opts: RunOptions): Promise<TicketRun> {
  const out: TicketRun = { created: 0, commented: 0, resolved: 0, failed: 0, skipped: null, more: false, noDebt: false, requests: 0 };
  const db = env.DB;
  const now = opts.now ?? new Date();
  const max = opts.maxRequests ?? MAX_SYNC_REQUESTS;
  const target = await getTarget(db, repoId);
  const repoRow = await getRepo(db, repoId);
  if (!target || !repoRow) return { ...out, skipped: "This repository has no Jira project or Linear team chosen." };
  const tracker = await getTracker(db, target.tracker_id);
  if (!tracker || tracker.org_id !== repoRow.org_id) return { ...out, skipped: "The tracker is not connected to this organization." };
  const repo: RepoInfo = { id: repoRow.id, fullName: repoRow.full_name, defaultBranch: repoRow.default_branch };

  // Debt is read only from the newest snapshot, and only when it is complete: an older one could resolve a ticket for
  // debt that is back, and one with unread code could resolve a ticket for debt it did not see.
  const snaps = await newestSnapshots(db, repoId);
  const fresh = snaps.complete && snaps.any && snaps.complete.id === snaps.any.id ? snapshotData(snaps.complete) : null;
  out.noDebt = !Array.isArray(fresh?.debt);
  const links = await listLinks(db, repoId);
  const proposals: Array<ProposalInfo & { created_at: string }> = await listProposals(db, repoId, 100);
  const createDebt = opts.create === true || (opts.create === "auto" && target.auto_debt === 1);
  const autoSince = target.auto_proposals === 1 ? target.auto_since : null;
  const debtActions = planDebt(fresh?.debt, links, { create: createDebt });
  // A click makes tickets for every approved proposal; the hourly run only for those since it was turned on.
  const wanted = opts.create === true ? proposals : opts.create === "auto" && autoSince ? proposals.filter((p) => p.created_at >= autoSince) : [];
  const linked = new Set(links.map((l) => l.subject));
  const proposalActions = planProposals(
    proposals.filter((p) => linked.has(proposalSubject(p.id)) || wanted.includes(p)),
    links,
    { create: wanted.length > 0 },
  );

  const clients = new Map<number, TrackerClient | null>([[tracker.id, await clientFor(env, tracker, opts.fetch)]]);
  const sent = () => [...clients.values()].reduce((n, c) => n + (c?.requests() ?? 0), 0);
  const byId = new Map(links.map((l) => [l.id, l]));
  const clientOf = async (link: LinkRow): Promise<TrackerClient | null> => {
    if (link.tracker_id === null) return null;
    if (!clients.has(link.tracker_id)) {
      const t = await getTracker(db, link.tracker_id);
      clients.set(link.tracker_id, t && t.org_id === repoRow.org_id ? await clientFor(env, t, opts.fetch) : null);
    }
    return clients.get(link.tracker_id) ?? null;
  };
  const destination = { project: target.project, issueType: target.issue_type };

  async function create(subject: string, draftOf: (ref: string) => ReturnType<typeof debtTicket>, count: number | null): Promise<void> {
    const client = clients.get(tracker!.id);
    if (!client) return void out.failed++;
    const ref = await ticketRef(repoId, subject);
    const claim = await claimLink(db, { repo_id: repoId, subject, ref, tracker_id: tracker!.id, kind: tracker!.kind, created_by: opts.userId, now: sqlTime(now) });
    // Someone else has it, or it has a ticket already.
    if (claim === null) return;
    try {
      const made = await client.create(draftOf(ref), destination);
      await fillLink(db, claim, made, count, sqlTime(now));
      out.created++;
    } catch (err) {
      console.error("ticket not created", repo.fullName, (err as Error).message);
      await dropClaim(db, claim);
      out.failed++;
    }
  }

  async function follow(a: DebtAction | ProposalAction): Promise<void> {
    if (a.kind === "create") {
      if ("group" in a) await create(debtSubject(a.group.rule, a.group.module), (ref) => debtTicket(env.APP_URL, repo, a.group, ref), a.group.count);
      else await create(proposalSubject(a.proposal.id), (ref) => proposalTicket(env.APP_URL, repo, a.proposal, ref), null);
      return;
    }
    const link = byId.get(a.linkId);
    if (!link) return;
    if (a.kind === "count") return setLinkState(db, link.id, "open", a.now, sqlTime(now));
    const client = await clientOf(link);
    if (!client || !link.external_id) return;
    const text = actionComment(a)!;
    try {
      if (a.kind === "resolve") {
        await client.resolve(link.external_id, text);
        await setLinkState(db, link.id, "resolved", "outcome" in a ? null : 0, sqlTime(now));
        out.resolved++;
      } else {
        await client.comment(link.external_id, text);
        await setLinkState(db, link.id, "open", a.now, sqlTime(now));
        out.commented++;
      }
    } catch (err) {
      // Tried again on the next run.
      console.error("ticket not updated", repo.fullName, (err as Error).message);
      out.failed++;
    }
  }

  // Following tickets made comes before making new ones, so a capped run never starves what is done.
  const ordered = [...debtActions, ...proposalActions].sort((a, b) => Number(a.kind === "create") - Number(b.kind === "create"));
  for (const a of ordered) {
    if (a.kind !== "count" && sent() + ACTION_COST > max) {
      out.more = true;
      break;
    }
    await follow(a);
  }
  out.requests = sent();
  await markSynced(db, repoId, sqlTime(now));
  if (out.created && opts.create === "auto") await audit(db, repoRow.org_id, null, "tickets_created", `${repo.fullName}: ${out.created} on its own`);
  return out;
}

/**
 * Claims whose run died before it recorded the ticket: the ticket is looked for by its reference, and recorded if it
 * was made; otherwise the claim is given up, so a later run makes it. Returns the requests spent.
 */
export async function recoverClaims(env: TicketEnv, now: Date, f?: Fetch): Promise<number> {
  let spent = 0;
  for (const link of await staleClaims(env.DB, sqlTime(new Date(now.getTime() - STALE_CLAIM_MS)))) {
    const tracker = link.tracker_id === null ? null : await getTracker(env.DB, link.tracker_id);
    const target = await getTarget(env.DB, link.repo_id);
    const client = await clientFor(env, tracker, f);
    if (!client || !target || target.tracker_id !== link.tracker_id) {
      await dropClaim(env.DB, link.id);
      continue;
    }
    try {
      const found = await client.findByRef(link.ref, { project: target.project, issueType: target.issue_type });
      if (found) await fillLink(env.DB, link.id, found, null, sqlTime(now));
      else await dropClaim(env.DB, link.id);
    } catch (err) {
      console.error("ticket claim not checked", (err as Error).message);
    }
    spent += client.requests();
  }
  return spent;
}

/** The hourly run's part: stale claims, then repositories in turn, within MAX_SYNC_REQUESTS requests to trackers. */
export async function syncTickets(env: TicketEnv, now = new Date(), f?: Fetch): Promise<{ repos: number; created: number; resolved: number; commented: number }> {
  let left = MAX_SYNC_REQUESTS - (await recoverClaims(env, now, f));
  const total = { repos: 0, created: 0, resolved: 0, commented: 0 };
  for (const repoId of await reposToSync(env.DB)) {
    if (left < ACTION_COST) break;
    const run = await runRepoTickets(env, repoId, { create: "auto", userId: null, now, maxRequests: left, fetch: f }).catch((err) => {
      console.error("ticket sync failed", repoId, (err as Error).message);
      return null;
    });
    total.repos++;
    if (!run) {
      left -= ACTION_COST;
      continue;
    }
    total.created += run.created;
    total.resolved += run.resolved;
    total.commented += run.commented;
    left -= run.requests;
  }
  return total;
}
