import { ARCH_FILE_PATH } from "@voxium/core";
import { parseArch, type StoredOutcome } from "./analysis";
import { bitbucketClient } from "./bitbucket-job";
import { getBranchSha as bitbucketSha, getFile as bitbucketFile } from "./bitbucket";
import { getBitbucketRepo } from "./bitbucket-store";
import type { D1Database } from "./d1";
import type { Env } from "./env";
import { getBranchSha, getFileAtRef, getInstallationToken } from "./github";
import { getBranchSha as gitlabSha, getFile as gitlabFile } from "./gitlab";
import { gitlabClient } from "./gitlab-job";
import { getGitlabProject } from "./gitlab-store";
import { newestHostSnapshots, type Host } from "./host-snapshots";
import type { OrgTokenRow } from "./org-tokens";
import { getOrg, newestSnapshots, type Decision, type ProposalRow } from "./store";
import { checkCounts, parseRepoRef, person, repoPage, repoRef, violationData, type RepoHost } from "./webhook-payloads";

/**
 * The public API: read only, under /api/v1, for one organization or the repositories its token names. Every query is
 * held to the token's organization and repositories, so an id of anyone else's is not found, as one that never was.
 */

export type ApiErrorCode = "unauthorized" | "rate_limited" | "not_found" | "invalid_request" | "method_not_allowed" | "not_set_up" | "upstream_unavailable" | "internal_error";
const STATUS: Record<ApiErrorCode, number> = {
  unauthorized: 401, rate_limited: 429, not_found: 404, invalid_request: 400, method_not_allowed: 405, not_set_up: 404, upstream_unavailable: 502, internal_error: 500,
};

export class ApiError extends Error {
  readonly status: number;
  constructor(
    readonly code: ApiErrorCode,
    message: string,
  ) {
    super(message);
    this.status = STATUS[code];
  }
}

const notFound = () => new ApiError("not_found", "There is nothing here that this token can read.");

const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 100;

interface Page {
  limit: number;
  cursor: string | null;
}

/** limit and cursor, and no parameter the endpoint does not know: a misspelt filter must not read as no filter. */
function pageOf(q: URLSearchParams, known: string[] = []): Page {
  only(q, ["limit", "cursor", ...known]);
  const raw = q.get("limit");
  const limit = raw === null ? DEFAULT_LIMIT : /^\d{1,4}$/.test(raw) ? Number(raw) : 0;
  if (limit < 1 || limit > MAX_LIMIT) throw new ApiError("invalid_request", `limit must be a whole number from 1 to ${MAX_LIMIT}.`);
  return { limit, cursor: q.get("cursor") };
}

function only(q: URLSearchParams, known: string[]): void {
  const odd = [...q.keys()].find((k) => !known.includes(k));
  if (odd !== undefined) throw new ApiError("invalid_request", `Unknown parameter ${JSON.stringify(odd.slice(0, 40))}.`);
}

const badCursor = () => new ApiError("invalid_request", "cursor must be the next_cursor of the page before.");
function idCursor(cursor: string | null, start: number): number {
  if (cursor === null) return start;
  if (!/^\d{1,15}$/.test(cursor)) throw badCursor();
  return Number(cursor);
}

/** One row more than the page is read, to know whether there is another page. */
function paged<R, T>(rows: R[], limit: number, cursorOf: (r: R) => string, map: (r: R) => T): { data: T[]; next_cursor: string | null } {
  const page = rows.slice(0, limit);
  return { data: page.map(map), next_cursor: rows.length > limit ? cursorOf(page[page.length - 1]) : null };
}

/** SQLite's UTC time as an ISO one. */
const iso = (t: string) => (/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(t) ? `${t.replace(" ", "T")}Z` : t);

interface RepoEntry {
  h: number;
  id: number;
  name: string;
  default_branch: string;
  is_private: number;
  status: string;
}
const HOSTS: RepoHost[] = ["github", "gitlab", "bitbucket"];

/** The repositories the token may read, all three hosts in one query. `at` narrows it to one, `after` to those past it. */
async function reachable(db: D1Database, token: OrgTokenRow, opts: { at?: { host: RepoHost; id: number }; after?: { host: RepoHost; id: number }; limit: number }): Promise<RepoEntry[]> {
  const part = (h: number, table: string, name: string, status: string) =>
    `SELECT ${h} AS h, r.id, r.${name} AS name, r.default_branch, r.is_private, ${status} AS status FROM ${table} r WHERE r.org_id = ?
       AND (? = 1 OR EXISTS (SELECT 1 FROM org_api_token_repos t WHERE t.token_id = ? AND t.host = '${HOSTS[h]}' AND t.repo_id = r.id))`;
  const scope = [token.org_id, token.all_repos, token.id];
  const at = opts.at ?? null;
  const after = opts.after ?? null;
  return (
    await db
      .prepare(
        `SELECT * FROM (${part(0, "repos", "full_name", "r.status")} UNION ALL ${part(1, "gitlab_projects", "path", "'active'")} UNION ALL ${part(2, "bitbucket_repos", "full_name", "'active'")})
         WHERE (? IS NULL OR (h = ? AND id = ?)) AND (? IS NULL OR h > ? OR (h = ? AND id > ?)) ORDER BY h, id LIMIT ?`,
      )
      .bind(
        ...scope, ...scope, ...scope,
        at && 1, at && HOSTS.indexOf(at.host), at && at.id,
        after && 1, after && HOSTS.indexOf(after.host), after && HOSTS.indexOf(after.host), after && after.id,
        opts.limit,
      )
      .all<RepoEntry>()
  ).results;
}

const hostOf = (r: RepoEntry) => HOSTS[r.h];
const refOf = (r: RepoEntry) => repoRef(hostOf(r), r.id);
const repoJson = (r: RepoEntry, appUrl: string) => ({
  id: refOf(r),
  host: hostOf(r),
  name: r.name,
  default_branch: r.default_branch,
  private: r.is_private === 1,
  set_up: r.status === "active",
  url: repoPage(appUrl, hostOf(r), r.id),
});

async function oneRepo(env: Env, token: OrgTokenRow, ref: string): Promise<RepoEntry> {
  const at = parseRepoRef(ref);
  const [repo] = at ? await reachable(env.DB, token, { at, limit: 1 }) : [];
  if (!repo) throw notFound();
  return repo;
}

async function repositories(env: Env, token: OrgTokenRow, q: URLSearchParams) {
  const { limit, cursor } = pageOf(q);
  const after = cursor === null ? undefined : (parseRepoRef(cursor) ?? undefined);
  if (cursor !== null && !after) throw badCursor();
  return paged(await reachable(env.DB, token, { after, limit: limit + 1 }), limit, refOf, (r) => repoJson(r, env.APP_URL));
}

/** A repository, with what its default branch was like when it was last analysed completely. */
async function repository(env: Env, repo: RepoEntry) {
  const s = hostOf(repo) === "github" ? (await newestSnapshots(env.DB, repo.id)).complete : (await newestHostSnapshots(env.DB, hostOf(repo) as Host, repo.id)).complete;
  const branch = s ? { commit: s.commit_sha, new_violations: s.new_count, known_issues: s.baseline_count, excepted: s.excepted_count, warnings: s.warn_count, analysed_at: iso(s.created_at) } : null;
  return { ...repoJson(repo, env.APP_URL), default_branch_state: branch };
}

interface StoredCheck {
  id: number;
  number: number;
  commit_sha: string;
  summary_json: string;
  created_at: string;
}

const CHECKS: Record<RepoHost, string> = {
  github: "SELECT id, pr_number AS number, commit_sha, summary_json, created_at FROM analyses WHERE repo_id = ? AND kind = 'pr_check' AND (? IS NULL OR pr_number = ?) AND (? IS NULL OR id = ?) ORDER BY id DESC LIMIT 1",
  gitlab: "SELECT id, mr_iid AS number, head_sha AS commit_sha, summary_json, created_at FROM gitlab_checks WHERE gl_project_id = ? AND (? IS NULL OR mr_iid = ?) AND (? IS NULL OR id = ?) ORDER BY id DESC LIMIT 1",
  bitbucket: "SELECT id, pr_id AS number, head_sha AS commit_sha, summary_json, created_at FROM bitbucket_checks WHERE bb_repo_id = ? AND (? IS NULL OR pr_id = ?) AND (? IS NULL OR id = ?) ORDER BY id DESC LIMIT 1",
};

async function storedCheck(env: Env, repo: RepoEntry, by: { pull?: number; id?: number }): Promise<{ row: StoredCheck; outcome: StoredOutcome }> {
  const pull = by.pull ?? null;
  const id = by.id ?? null;
  const row = await env.DB.prepare(CHECKS[hostOf(repo)]).bind(repo.id, pull, pull, id, id).first<StoredCheck>();
  if (!row) throw new ApiError("not_found", "No pull request of this repository was checked yet, or not this one.");
  return { row, outcome: JSON.parse(row.summary_json) as StoredOutcome };
}

/** A page of a check's violations. A stored check never changes, so the cursor is simply how far the list was read. */
function violations(outcome: StoredOutcome, { limit, cursor }: Page) {
  const from = idCursor(cursor, 0);
  const list = outcome.newViolations ?? [];
  return { data: list.slice(from, from + limit).map(violationData), next_cursor: from + limit < list.length ? String(from + limit) : null };
}

async function latestCheck(env: Env, repo: RepoEntry, q: URLSearchParams) {
  only(q, ["pull_request"]);
  const pr = q.get("pull_request");
  if (pr !== null && !/^[1-9]\d{0,9}$/.test(pr)) throw new ApiError("invalid_request", "pull_request must be the number of a pull request.");
  const { row, outcome } = await storedCheck(env, repo, { pull: pr === null ? undefined : Number(pr) });
  const page = repoPage(env.APP_URL, hostOf(repo), repo.id);
  return {
    id: row.id,
    ...checkCounts({ number: row.number, commit: row.commit_sha, outcome: { ...outcome, newViolations: outcome.newViolations ?? [] } }),
    checked_at: iso(row.created_at),
    url: hostOf(repo) === "github" ? `${page}/pulls/${row.number}` : page,
    violations: violations(outcome, { limit: MAX_LIMIT, cursor: null }),
  };
}

const PROPOSAL_STATUS = ["pending", "pr_open", "merged", "rejected"];

/** Proposals are kept for GitHub repositories only, so the others have none. */
async function proposals(env: Env, repo: RepoEntry, q: URLSearchParams) {
  const { limit, cursor } = pageOf(q, ["status"]);
  const status = q.get("status");
  if (status !== null && !PROPOSAL_STATUS.includes(status)) throw new ApiError("invalid_request", `status must be one of ${PROPOSAL_STATUS.join(", ")}.`);
  const before = idCursor(cursor, Number.MAX_SAFE_INTEGER);
  if (hostOf(repo) !== "github") return { data: [], next_cursor: null };
  const rows = (
    await env.DB.prepare("SELECT * FROM proposals WHERE repo_id = ? AND id < ? AND (? IS NULL OR status = ?) ORDER BY id DESC LIMIT ?").bind(repo.id, before, status, status, limit + 1).all<ProposalRow>()
  ).results;
  return paged(rows, limit, (p) => String(p.id), (p) => ({
    id: p.id,
    title: p.title,
    summary: p.summary,
    rationale: p.rationale,
    status: p.status,
    requested_by: person(p.requester_login),
    decided_by: person(p.decided_by),
    decision_reason: p.decided_reason,
    pull_request: p.pr_number,
    created_at: iso(p.created_at),
    url: `${repoPage(env.APP_URL, "github", repo.id)}/proposals/${p.id}`,
  }));
}

/** The decision log, the newest record first. Like proposals, for GitHub repositories. */
async function decisions(env: Env, repo: RepoEntry, q: URLSearchParams) {
  const { limit, cursor } = pageOf(q);
  const before = idCursor(cursor, Number.MAX_SAFE_INTEGER);
  if (hostOf(repo) !== "github") return { data: [], next_cursor: null };
  type Row = Omit<Decision, "changes"> & { id: number; changes_json: string };
  const rows = (
    await env.DB.prepare("SELECT d.* FROM decisions d JOIN repos r ON r.github_repo_id = d.github_repo_id WHERE r.id = ? AND d.id < ? ORDER BY d.id DESC LIMIT ?").bind(repo.id, before, limit + 1).all<Row>()
  ).results;
  return paged(rows, limit, (d) => String(d.id), (d) => ({
    id: d.id,
    pull_request: d.pr_number,
    kind: d.kind,
    title: d.title,
    changes: JSON.parse(d.changes_json) as string[],
    reason: d.reason,
    proposed_by: person(d.proposed_by),
    approved_by: person(d.approved_by),
    merged_by: person(d.merged_by),
    commit: d.head_sha,
    merged_at: iso(d.merged_at),
  }));
}

const RULES_CACHE_MS = 60_000;
const rulesCache = new Map<string, { at: number; value: object }>();
export const clearRulesCache = () => rulesCache.clear();

/** The text of the rules on the default branch and its commit, read from the host now. */
async function archAt(env: Env, repo: RepoEntry): Promise<{ commit: string; text: string | null }> {
  if (hostOf(repo) === "gitlab") {
    const project = (await getGitlabProject(env.DB, repo.id))!;
    const c = await gitlabClient(env, project);
    const commit = await gitlabSha(c, project.project_id, repo.default_branch);
    return { commit, text: await gitlabFile(c, project.project_id, ARCH_FILE_PATH, commit) };
  }
  if (hostOf(repo) === "bitbucket") {
    const c = await bitbucketClient(env, (await getBitbucketRepo(env.DB, repo.id))!);
    const commit = await bitbucketSha(c, repo.default_branch);
    return { commit, text: await bitbucketFile(c, ARCH_FILE_PATH, commit) };
  }
  const row = await env.DB.prepare("SELECT org_id FROM repos WHERE id = ?").bind(repo.id).first<{ org_id: number }>();
  const org = row && (await getOrg(env.DB, row.org_id));
  if (!org) throw notFound();
  const gh = await getInstallationToken({ appId: env.GITHUB_APP_ID, privateKey: env.GITHUB_APP_PRIVATE_KEY }, org.installation_id);
  const commit = await getBranchSha(gh, repo.name, repo.default_branch);
  return { commit, text: await getFileAtRef(gh, repo.name, ARCH_FILE_PATH, commit) };
}

/** The rules live in the repository, so they are read there, and answered from memory for a minute. */
async function rules(env: Env, repo: RepoEntry, q: URLSearchParams, now = Date.now()) {
  only(q, []);
  const key = refOf(repo);
  const hit = rulesCache.get(key);
  if (hit && now - hit.at < RULES_CACHE_MS) return hit.value;
  let found: { commit: string; text: string | null };
  try {
    found = await archAt(env, repo);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    console.error("api could not read the rules", repo.name, (err as Error).message);
    throw new ApiError("upstream_unavailable", "The rules could not be read from where the repository is hosted. Try again.");
  }
  const arch = parseArch(found.text);
  if (!arch) throw new ApiError("not_set_up", `There are no valid rules on ${repo.default_branch}.`);
  const value = {
    commit: found.commit,
    layers: arch.layers,
    modules: Object.entries(arch.modules).map(([name, m]) => ({ name, paths: m.paths, description: m.description ?? null })),
    rules: arch.rules,
    exceptions: arch.exceptions,
  };
  if (rulesCache.size >= 20) rulesCache.clear();
  rulesCache.set(key, { at: now, value });
  return value;
}

/** Answer a request for the path under /api/v1, already split. Throws ApiError for what cannot be answered. */
export async function answer(env: Env, token: OrgTokenRow, path: string[], q: URLSearchParams): Promise<object> {
  if (path[0] !== "repositories") throw notFound();
  if (path.length === 1) return repositories(env, token, q);
  const repo = await oneRepo(env, token, path[1]);
  const rest = path.slice(2);
  if (!rest.length) {
    only(q, []);
    return repository(env, repo);
  }
  if (rest.length === 1 && rest[0] === "rules") return rules(env, repo, q);
  if (rest.length === 1 && rest[0] === "proposals") return proposals(env, repo, q);
  if (rest.length === 1 && rest[0] === "decisions") return decisions(env, repo, q);
  if (rest.length === 2 && rest[0] === "checks" && rest[1] === "latest") return latestCheck(env, repo, q);
  if (rest.length === 3 && rest[0] === "checks" && /^[1-9]\d{0,14}$/.test(rest[1]) && rest[2] === "violations") {
    const page = pageOf(q);
    return violations((await storedCheck(env, repo, { id: Number(rest[1]) })).outcome, page);
  }
  throw notFound();
}
