import { hashToken, MAX_TOKEN_DAYS, newToken, sqlTime } from "./api-tokens";
import type { D1Database } from "./d1";
import type { RepoHost } from "./webhook-payloads";

/**
 * Tokens of the public API, made by an Owner for the whole organization or for chosen repositories. They only read.
 * They are kept apart from a repository's tokens (api-tokens.ts), with a prefix and a table of their own, so a token of
 * one kind is never even looked up where the other is used.
 */
export const ORG_TOKEN_PREFIX = "vxo_";
const TOKEN = /^vxo_[A-Za-z0-9_-]{43}$/;
/** The most tokens an organization may have that are not revoked. */
export const MAX_ORG_TOKENS = 10;
/** Requests a token may make in an hour, counted from the full hour. */
export const REQUESTS_PER_HOUR = 600;
/** The most repositories a token that is not for all may name. */
export const MAX_TOKEN_REPOS = 100;

export interface OrgTokenRow {
  id: number;
  org_id: number;
  name: string;
  prefix: string;
  all_repos: number;
  created_by: number | null;
  created_at: string;
  expires_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  window_start: number;
  window_count: number;
  login?: string | null;
  /** How many repositories it names, when it is not for all. */
  repos?: number;
}

export interface TokenRepo {
  host: RepoHost;
  id: number;
}

const TABLE: Record<RepoHost, string> = { github: "repos", gitlab: "gitlab_projects", bitbucket: "bitbucket_repos" };

/** Those of the repositories that are this organization's, so that a form can never name another's. */
export async function ownRepos(db: D1Database, orgId: number, repos: TokenRepo[]): Promise<TokenRepo[]> {
  const out: TokenRepo[] = [];
  for (const host of Object.keys(TABLE) as RepoHost[]) {
    const ids = repos.filter((r) => r.host === host).map((r) => r.id);
    if (!ids.length) continue;
    const rows = await db.prepare(`SELECT id FROM ${TABLE[host]} WHERE org_id = ? AND id IN (SELECT value FROM json_each(?))`).bind(orgId, JSON.stringify(ids)).all<{ id: number }>();
    out.push(...rows.results.map((r) => ({ host, id: r.id })));
  }
  return out;
}

/** Create a token, for every repository when repos is null. Null when the organization has MAX_ORG_TOKENS. The token is shown once. */
export async function createOrgToken(
  db: D1Database,
  t: { org_id: number; name: string; days: number; created_by: number; repos: TokenRepo[] | null },
  now = new Date(),
): Promise<{ token: string; row: Pick<OrgTokenRow, "id" | "prefix" | "expires_at"> } | null> {
  const token = newToken(ORG_TOKEN_PREFIX);
  const expires = sqlTime(new Date(now.getTime() + Math.min(MAX_TOKEN_DAYS, Math.max(1, t.days)) * 86_400_000));
  const row = await db
    .prepare(
      `INSERT INTO org_api_tokens (org_id, name, token_hash, prefix, all_repos, created_by, expires_at)
       SELECT ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM org_api_tokens WHERE org_id = ? AND revoked_at IS NULL AND expires_at > ?) < ?
       RETURNING id, prefix, expires_at`,
    )
    .bind(t.org_id, t.name, await hashToken(token), token.slice(0, ORG_TOKEN_PREFIX.length + 6), t.repos ? 0 : 1, t.created_by, expires, t.org_id, sqlTime(now), MAX_ORG_TOKENS)
    .first<Pick<OrgTokenRow, "id" | "prefix" | "expires_at">>();
  if (!row) return null;
  // A token whose repositories could not be saved reaches none, and is never shown.
  if (t.repos) {
    await db
      .prepare("INSERT INTO org_api_token_repos (token_id, host, repo_id) SELECT ?, json_extract(value, '$.host'), json_extract(value, '$.id') FROM json_each(?) WHERE true ON CONFLICT DO NOTHING")
      .bind(row.id, JSON.stringify(t.repos))
      .run();
  }
  return { token, row };
}

/** An organization's tokens, newest first. Never their hashes. */
export async function listOrgTokens(db: D1Database, orgId: number): Promise<OrgTokenRow[]> {
  return (
    await db
      .prepare(
        `SELECT t.id, t.org_id, t.name, t.prefix, t.all_repos, t.created_by, t.created_at, t.expires_at, t.last_used_at, t.revoked_at, t.window_start, t.window_count, u.login,
           (SELECT COUNT(*) FROM org_api_token_repos r WHERE r.token_id = t.id) AS repos
         FROM org_api_tokens t LEFT JOIN users u ON u.id = t.created_by WHERE t.org_id = ? ORDER BY t.id DESC LIMIT 50`,
      )
      .bind(orgId)
      .all<OrgTokenRow>()
  ).results;
}

/** Revoke a token of this organization, by name for the log. Ids of other organizations find nothing. */
export async function revokeOrgToken(db: D1Database, orgId: number, id: number): Promise<string | null> {
  const row = await db
    .prepare("UPDATE org_api_tokens SET revoked_at = datetime('now') WHERE org_id = ? AND id = ? AND revoked_at IS NULL RETURNING name")
    .bind(orgId, id)
    .first<{ name: string }>();
  return row?.name ?? null;
}

export interface Rate {
  limit: number;
  remaining: number;
  /** When the count starts again, in seconds since 1970. */
  reset: number;
}
export type OrgAuth = { ok: true; token: OrgTokenRow; rate: Rate } | { ok: false; why: "invalid" } | { ok: false; why: "limited"; rate: Rate };

/**
 * Tokens over their limit and when that ends, so that a client that goes on asking costs no more D1 writes. Only what
 * this Worker's memory holds: without it the limit still stands, from the count in D1. At most a few hundred.
 */
const spent = new Map<string, number>();
export const clearSpent = () => spent.clear();

/**
 * The token a request carries as "Authorization: Bearer vxo_...", when it is one Voxium made, not revoked and not run
 * out, and within its requests for the hour. One statement finds it, counts the request and notes when it was used, so
 * a request costs one row written. Cookies are never looked at.
 */
export async function orgTokenFromRequest(db: D1Database, req: Request, now = new Date()): Promise<OrgAuth> {
  const m = /^Bearer (\S+)$/.exec(req.headers.get("authorization") ?? "");
  if (!m || !TOKEN.test(m[1])) return { ok: false, why: "invalid" };
  const hash = await hashToken(m[1]);
  const hour = Math.floor(now.getTime() / 3_600_000);
  const rate = (used: number): Rate => ({ limit: REQUESTS_PER_HOUR, remaining: Math.max(0, REQUESTS_PER_HOUR - used), reset: (hour + 1) * 3600 });
  if (spent.get(hash) === hour) return { ok: false, why: "limited", rate: rate(REQUESTS_PER_HOUR) };
  const token = await db
    .prepare(
      `UPDATE org_api_tokens SET window_count = CASE WHEN window_start = ? THEN window_count + 1 ELSE 1 END, window_start = ?, last_used_at = ?
       WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ? RETURNING *`,
    )
    .bind(hour, hour, sqlTime(now), hash, sqlTime(now))
    .first<OrgTokenRow>();
  if (!token) return { ok: false, why: "invalid" };
  if (token.window_count > REQUESTS_PER_HOUR) {
    if (spent.size > 200) spent.clear();
    spent.set(hash, hour);
    return { ok: false, why: "limited", rate: rate(token.window_count) };
  }
  return { ok: true, token, rate: rate(token.window_count) };
}
