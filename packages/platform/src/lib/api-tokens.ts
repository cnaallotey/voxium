import type { D1Database } from "./d1";
import type { RepoRow } from "./store";

/** Tokens start with this, so that a leaked one is easy to recognise and to scan for. */
export const TOKEN_PREFIX = "vxr_";
/** The longest a token may live. */
export const MAX_TOKEN_DAYS = 365;
/** The most tokens a repository may have that are not revoked, so that a page or a mistake cannot pile them up. */
export const MAX_TOKENS = 20;
const TOKEN = /^vxr_[A-Za-z0-9_-]{43}$/;

export interface ApiTokenRow {
  id: number;
  repo_id: number;
  name: string;
  token_hash: string;
  prefix: string;
  scope: "report";
  /** 1 when the token may also use the hosted MCP server: read the rules and check changes, never write. */
  mcp?: number;
  created_by: number | null;
  created_at: string;
  expires_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  login?: string | null;
}

const toHex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export async function hashToken(token: string): Promise<string> {
  return toHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
}

/** A new token: 32 random bytes. Only its hash is stored. */
export function newToken(prefix: string = TOKEN_PREFIX): string {
  return `${prefix}${base64url(crypto.getRandomValues(new Uint8Array(32)))}`;
}

export const sqlTime = (d: Date) => d.toISOString().replace("T", " ").slice(0, 19);

/** Create a token for a repository, or null when it has MAX_TOKENS already. Returns the token, which is shown once. */
export async function createToken(db: D1Database, t: { repo_id: number; name: string; days: number; created_by: number; mcp?: boolean }, now = new Date()): Promise<{ token: string; row: Pick<ApiTokenRow, "id" | "prefix" | "expires_at"> } | null> {
  const token = newToken();
  const expires = sqlTime(new Date(now.getTime() + Math.min(MAX_TOKEN_DAYS, Math.max(1, t.days)) * 86_400_000));
  const row = await db
    .prepare(
      `INSERT INTO api_tokens (repo_id, name, token_hash, prefix, scope, mcp, created_by, expires_at)
       SELECT ?, ?, ?, ?, 'report', ?, ?, ? WHERE (SELECT COUNT(*) FROM api_tokens WHERE repo_id = ? AND revoked_at IS NULL) < ?
       RETURNING id, prefix, expires_at`,
    )
    .bind(t.repo_id, t.name, await hashToken(token), token.slice(0, TOKEN_PREFIX.length + 6), t.mcp ? 1 : 0, t.created_by, expires, t.repo_id, MAX_TOKENS)
    .first<Pick<ApiTokenRow, "id" | "prefix" | "expires_at">>();
  return row ? { token, row } : null;
}

export async function listTokens(db: D1Database, repoId: number): Promise<ApiTokenRow[]> {
  return (
    await db
      .prepare("SELECT t.*, u.login FROM api_tokens t LEFT JOIN users u ON u.id = t.created_by WHERE t.repo_id = ? ORDER BY t.id DESC LIMIT 100")
      .bind(repoId)
      .all<ApiTokenRow>()
  ).results;
}

/** Revoke a token of this repository. Ids of other repositories find nothing. True when one was revoked. */
export async function revokeToken(db: D1Database, repoId: number, id: number): Promise<boolean> {
  const row = await db
    .prepare("UPDATE api_tokens SET revoked_at = datetime('now') WHERE repo_id = ? AND id = ? AND revoked_at IS NULL RETURNING id")
    .bind(repoId, id)
    .first<{ id: number }>();
  return row !== null;
}

/**
 * The token a request carries as "Authorization: Bearer vxr_...", when it is one Voxium made, not revoked and not run out,
 * with the repository it belongs to. Cookies are never looked at, so a browser session cannot stand in for a token, nor a
 * token for a session. A token of the public API (org-tokens.ts) has another prefix and another table: it is nothing here.
 */
export async function tokenFromRequest(db: D1Database, req: Request, now = new Date()): Promise<{ token: ApiTokenRow; repo: RepoRow } | null> {
  const header = req.headers.get("authorization") ?? "";
  const m = /^Bearer (\S+)$/.exec(header);
  if (!m || !TOKEN.test(m[1])) return null;
  const token = await db
    .prepare("SELECT * FROM api_tokens WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?")
    .bind(await hashToken(m[1]), sqlTime(now))
    .first<ApiTokenRow>();
  if (!token) return null;
  const repo = await db.prepare("SELECT * FROM repos WHERE id = ?").bind(token.repo_id).first<RepoRow>();
  if (!repo) return null;
  await db.prepare("UPDATE api_tokens SET last_used_at = ? WHERE id = ?").bind(sqlTime(now), token.id).run();
  return { token, repo };
}

/** The tools of the Voxium MCP server. A report naming any other is refused. */
export const AGENT_TOOLS = ["get_architecture", "get_rules_for_path", "check_import", "check_change", "propose_architecture_change", "get_system_context", "check_service_call"] as const;
/** Calling one of these is looking at the rules before writing. */
export const CHECK_TOOLS = new Set<string>(["get_rules_for_path", "check_import", "check_change", "get_system_context", "check_service_call"]);
export const MAX_REPORT_BYTES = 64 * 1024;
export const MAX_REPORT_SESSIONS = 100;
/** The most sessions one token may send in an hour. */
export const MAX_SESSIONS_PER_HOUR = 1000;

export interface AgentReport {
  branch: string | null;
  commit: string | null;
  sessions: Array<{ id: string; started: string; calls: Record<string, number> }>;
}

/** A report as `voxium report` sends it, checked field by field. Anything else is refused, with why. */
export function parseReport(text: string): { ok: true; report: AgentReport } | { ok: false; error: string } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: "The report is not JSON." };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return { ok: false, error: "The report must be an object." };
  const d = data as Record<string, unknown>;
  const branch = d.branch ?? null;
  if (branch !== null && (typeof branch !== "string" || !branch || branch.length > 255 || /[\p{C}\s]/u.test(branch))) return { ok: false, error: "branch must be a branch name." };
  const commit = d.commit ?? null;
  if (commit !== null && (typeof commit !== "string" || !/^[0-9a-f]{40}$/.test(commit))) return { ok: false, error: "commit must be a full commit sha." };
  if (!Array.isArray(d.sessions) || d.sessions.length === 0 || d.sessions.length > MAX_REPORT_SESSIONS) return { ok: false, error: `sessions must be 1 to ${MAX_REPORT_SESSIONS} sessions.` };
  const sessions: AgentReport["sessions"] = [];
  for (const s of d.sessions as Array<Record<string, unknown>>) {
    if (!s || typeof s !== "object") return { ok: false, error: "Each session must be an object." };
    if (typeof s.id !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(s.id)) return { ok: false, error: "A session id must be 8 to 64 letters, digits, - and _." };
    if (typeof s.started !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(s.started) || Number.isNaN(Date.parse(s.started))) return { ok: false, error: "started must be a UTC ISO time." };
    const calls = s.calls;
    if (!calls || typeof calls !== "object" || Array.isArray(calls)) return { ok: false, error: "calls must be an object of tool names to counts." };
    const clean: Record<string, number> = {};
    for (const [tool, n] of Object.entries(calls)) {
      if (!(AGENT_TOOLS as readonly string[]).includes(tool)) return { ok: false, error: `Unknown tool ${JSON.stringify(tool.slice(0, 40))}.` };
      if (!Number.isInteger(n) || (n as number) < 0 || (n as number) > 100_000) return { ok: false, error: "A count must be a whole number up to 100000." };
      clean[tool] = n as number;
    }
    sessions.push({ id: s.id, started: s.started, calls: clean });
  }
  return { ok: true, report: { branch: branch as string | null, commit: commit as string | null, sessions } };
}

/**
 * Store a report's sessions. A session sent again is updated, but only by the token that sent it first, so one token
 * cannot overwrite another's. Null when the token sent too many sessions in the last hour.
 */
export async function saveReport(db: D1Database, token: ApiTokenRow, report: AgentReport): Promise<number | null> {
  const recent = await db
    .prepare("SELECT COUNT(*) AS n FROM agent_sessions WHERE token_id = ? AND created_at > datetime('now', '-1 hour')")
    .bind(token.id)
    .first<{ n: number }>();
  if ((recent?.n ?? 0) + report.sessions.length > MAX_SESSIONS_PER_HOUR) return null;
  const insert = db.prepare(
    `INSERT INTO agent_sessions (repo_id, token_id, session_key, branch, commit_sha, started_at, calls_json, checked)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (repo_id, session_key) DO UPDATE SET branch = excluded.branch, commit_sha = excluded.commit_sha,
       calls_json = excluded.calls_json, checked = excluded.checked WHERE agent_sessions.token_id = excluded.token_id`,
  );
  await db.batch(
    report.sessions.map((s) =>
      insert.bind(token.repo_id, token.id, s.id, report.branch, report.commit, s.started.slice(0, 19).replace("T", " "), JSON.stringify(s.calls), Object.entries(s.calls).some(([t, n]) => CHECK_TOOLS.has(t) && n > 0) ? 1 : 0),
    ),
  );
  return report.sessions.length;
}

/** How many agent sessions a repository had, and how many of them looked at the rules: in the last days, or on one branch. */
export async function agentSummary(db: D1Database, repoId: number, by: { days: number } | { branch: string }): Promise<{ sessions: number; checked: number }> {
  const row =
    "days" in by
      ? await db
          .prepare("SELECT COUNT(*) AS sessions, COALESCE(SUM(checked), 0) AS checked FROM agent_sessions WHERE repo_id = ? AND started_at > datetime('now', ?)")
          .bind(repoId, `-${Math.floor(by.days)} days`)
          .first<{ sessions: number; checked: number }>()
      : await db
          .prepare("SELECT COUNT(*) AS sessions, COALESCE(SUM(checked), 0) AS checked FROM agent_sessions WHERE repo_id = ? AND branch = ?")
          .bind(repoId, by.branch)
          .first<{ sessions: number; checked: number }>();
  return { sessions: row?.sessions ?? 0, checked: row?.checked ?? 0 };
}
