import type { D1Database } from "./d1";
import type { LinkState, TrackerKind } from "./tickets";

/** Jira and Linear in D1: the trackers an organization connected, where each repository's tickets go, and the tickets made. */

export interface TrackerRow {
  id: number;
  org_id: number;
  kind: TrackerKind;
  site: string;
  account: string | null;
  display_name: string;
  token_enc: string;
  token_hint: string;
  connected_by: number | null;
  created_at: string;
}

export interface TargetRow {
  repo_id: number;
  tracker_id: number;
  project: string;
  project_key: string;
  project_name: string;
  issue_type: string | null;
  auto_debt: number;
  auto_proposals: number;
  auto_since: string | null;
  synced_at: string | null;
}

export interface LinkRow extends LinkState {
  repo_id: number;
  ref: string;
  tracker_id: number | null;
  kind: TrackerKind;
  external_id: string | null;
  external_key: string | null;
  url: string | null;
  created_at: string;
  updated_at: string;
}

export async function listTrackers(db: D1Database, orgId: number): Promise<TrackerRow[]> {
  return (await db.prepare("SELECT * FROM ticket_trackers WHERE org_id = ? ORDER BY kind").bind(orgId).all<TrackerRow>()).results;
}

export async function getTracker(db: D1Database, id: number): Promise<TrackerRow | null> {
  return db.prepare("SELECT * FROM ticket_trackers WHERE id = ?").bind(id).first<TrackerRow>();
}

/** Connect a tracker, or replace the credential of the one of that kind the organization has. */
export async function saveTracker(db: D1Database, t: Omit<TrackerRow, "id" | "created_at">): Promise<void> {
  await db
    .prepare(
      `INSERT INTO ticket_trackers (org_id, kind, site, account, display_name, token_enc, token_hint, connected_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (org_id, kind) DO UPDATE SET site = excluded.site, account = excluded.account, display_name = excluded.display_name,
         token_enc = excluded.token_enc, token_hint = excluded.token_hint, connected_by = excluded.connected_by, created_at = datetime('now')`,
    )
    .bind(t.org_id, t.kind, t.site, t.account, t.display_name, t.token_enc, t.token_hint, t.connected_by)
    .run();
}

/**
 * Disconnect a tracker. The repositories that sent tickets there send none until they choose again; the tickets made
 * stay in ticket_links, without their tracker, so the same debt never gets a second one if it is connected again.
 */
export async function deleteTracker(db: D1Database, orgId: number, kind: TrackerKind): Promise<boolean> {
  const row = await db.prepare("DELETE FROM ticket_trackers WHERE org_id = ? AND kind = ? RETURNING id").bind(orgId, kind).first<{ id: number }>();
  return row !== null;
}

/** A tracker credential sealed again with its own key. Only when it was not changed meanwhile. */
export async function resealTracker(db: D1Database, id: number, before: string, after: string): Promise<void> {
  await db.prepare("UPDATE ticket_trackers SET token_enc = ? WHERE id = ? AND token_enc = ?").bind(after, id, before).run();
}

export async function getTarget(db: D1Database, repoId: number): Promise<(TargetRow & { kind: TrackerKind }) | null> {
  return db
    .prepare("SELECT t.*, k.kind FROM repo_ticket_targets t JOIN ticket_trackers k ON k.id = t.tracker_id WHERE t.repo_id = ?")
    .bind(repoId)
    .first<TargetRow & { kind: TrackerKind }>();
}

/** Set where a repository's tickets go. auto_since moves only when automatic proposal tickets are turned on. */
export async function saveTarget(db: D1Database, t: Omit<TargetRow, "auto_since" | "synced_at">, userId: number, now: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO repo_ticket_targets (repo_id, tracker_id, project, project_key, project_name, issue_type, auto_debt, auto_proposals, auto_since, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? THEN ? END, ?, ?)
       ON CONFLICT (repo_id) DO UPDATE SET tracker_id = excluded.tracker_id, project = excluded.project, project_key = excluded.project_key,
         project_name = excluded.project_name, issue_type = excluded.issue_type, auto_debt = excluded.auto_debt,
         auto_since = CASE WHEN excluded.auto_proposals = 1 AND repo_ticket_targets.auto_proposals = 0 THEN excluded.auto_since
                           WHEN excluded.auto_proposals = 1 THEN repo_ticket_targets.auto_since END,
         auto_proposals = excluded.auto_proposals, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    )
    .bind(t.repo_id, t.tracker_id, t.project, t.project_key, t.project_name, t.issue_type, t.auto_debt, t.auto_proposals, t.auto_proposals, now, userId, now)
    .run();
}

export async function deleteTarget(db: D1Database, repoId: number): Promise<void> {
  await db.prepare("DELETE FROM repo_ticket_targets WHERE repo_id = ?").bind(repoId).run();
}

export async function listLinks(db: D1Database, repoId: number): Promise<LinkRow[]> {
  return (await db.prepare("SELECT * FROM ticket_links WHERE repo_id = ? ORDER BY id").bind(repoId).all<LinkRow>()).results;
}

/**
 * Claim a subject before the tracker is asked for its ticket. Atomic: of two runs at once only one gets the claim, and
 * a subject that has a ticket already, in any state, is never claimed again. The claim's id, or null.
 */
export async function claimLink(db: D1Database, l: { repo_id: number; subject: string; ref: string; tracker_id: number; kind: TrackerKind; created_by: number | null; now: string }): Promise<number | null> {
  const row = await db
    .prepare(
      `INSERT INTO ticket_links (repo_id, subject, ref, tracker_id, kind, state, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'creating', ?, ?, ?)
       ON CONFLICT (repo_id, subject) DO NOTHING RETURNING id`,
    )
    .bind(l.repo_id, l.subject, l.ref, l.tracker_id, l.kind, l.created_by, l.now, l.now)
    .first<{ id: number }>();
  return row?.id ?? null;
}

/** The ticket a claim made. */
export async function fillLink(db: D1Database, id: number, t: { id: string; key: string; url: string }, count: number | null, now: string): Promise<void> {
  await db
    .prepare("UPDATE ticket_links SET external_id = ?, external_key = ?, url = ?, state = 'open', last_count = ?, updated_at = ? WHERE id = ? AND state = 'creating'")
    .bind(t.id, t.key, t.url, count, now, id)
    .run();
}

/** Give a claim back when no ticket was made, so a later run can try again. */
export async function dropClaim(db: D1Database, id: number): Promise<void> {
  await db.prepare("DELETE FROM ticket_links WHERE id = ? AND state = 'creating'").bind(id).run();
}

export async function setLinkState(db: D1Database, id: number, state: "open" | "resolved", count: number | null, now: string): Promise<void> {
  await db.prepare("UPDATE ticket_links SET state = ?, last_count = COALESCE(?, last_count), updated_at = ? WHERE id = ?").bind(state, count, now, id).run();
}

/** Claims older than `before` whose run never recorded a ticket. */
export async function staleClaims(db: D1Database, before: string, limit = 5): Promise<LinkRow[]> {
  return (await db.prepare("SELECT * FROM ticket_links WHERE state = 'creating' AND created_at < ? ORDER BY id LIMIT ?").bind(before, limit).all<LinkRow>()).results;
}

/**
 * Repositories whose tickets a cron run looks at: those with a destination that make tickets on their own or have
 * tickets already. Least recently looked at first, so that a capped run reaches every one in turn.
 */
export async function reposToSync(db: D1Database, limit = 5): Promise<number[]> {
  const rows = await db
    .prepare(
      `SELECT t.repo_id FROM repo_ticket_targets t
       WHERE t.auto_debt = 1 OR t.auto_proposals = 1 OR EXISTS (SELECT 1 FROM ticket_links l WHERE l.repo_id = t.repo_id AND l.state != 'creating')
       ORDER BY COALESCE(t.synced_at, '') LIMIT ?`,
    )
    .bind(limit)
    .all<{ repo_id: number }>();
  return rows.results.map((r) => r.repo_id);
}

/** Mark a repository's tickets as looked at, so the next run starts with others. */
export async function markSynced(db: D1Database, repoId: number, now: string): Promise<void> {
  await db.prepare("UPDATE repo_ticket_targets SET synced_at = ? WHERE repo_id = ?").bind(now, repoId).run();
}

/** The ticket of a proposal, for its page. */
export async function proposalLink(db: D1Database, repoId: number, proposalId: number): Promise<LinkRow | null> {
  return db.prepare("SELECT * FROM ticket_links WHERE repo_id = ? AND subject = ? AND state != 'creating'").bind(repoId, `proposal:${proposalId}`).first<LinkRow>();
}
