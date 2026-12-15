import type { GhPullFile } from "./github";

/**
 * GitLab's REST API, for the projects connected with a project access token. Self-managed instances are allowed, so
 * the address of one is someone's input: only https on a public host name is taken (no IP address, credentials, odd
 * port, query or fragment), redirects are refused, and the Worker's fetch is strictly public, so a request can never
 * reach a private network. Every call has a timeout.
 */

const TIMEOUT_MS = 20_000;
/** The most files a tree may list: about as many as a GitHub tree before it is cut. */
const MAX_TREE_PAGES = 300;

export class GitlabError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

/** The base address of a GitLab instance as Voxium keeps it, such as https://gitlab.com, or null when it is not one. */
export function gitlabBase(input: string): string | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
  if (url.port && url.port !== "443") return null;
  const host = url.hostname.toLowerCase();
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(host)) return null;
  // A name made of digits only is an IP address in disguise.
  if (/^[0-9.]+$/.test(host) || /\.(local|localhost|internal|lan|home|corp|intranet)$/.test(host) || host === "localhost") return null;
  const path = url.pathname.replace(/\/+$/, "");
  if (path && !/^(\/[A-Za-z0-9._~-]+)+$/.test(path)) return null;
  return `https://${host}${path}`;
}

export const isProjectToken = (t: string) => /^[A-Za-z0-9_.-]{20,200}$/.test(t);

export interface GlClient {
  base: string;
  token: string;
}

async function gl(c: GlClient, path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${c.base}/api/v4${path}`, {
    ...init,
    headers: { "PRIVATE-TOKEN": c.token, accept: "application/json", ...(init.body ? { "content-type": "application/json" } : {}), ...(init.headers ?? {}) },
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

async function json<T>(res: Response, what: string): Promise<T> {
  if (!res.ok) throw new GitlabError(`GitLab ${what} failed: ${res.status}`, res.status);
  return (await res.json()) as T;
}

const enc = encodeURIComponent;
export const projectRef = (idOrPath: number | string) => enc(String(idOrPath));

export interface GlProject {
  id: number;
  path_with_namespace: string;
  default_branch: string | null;
  web_url: string;
  visibility?: string;
}

export const getProject = async (c: GlClient, idOrPath: number | string) => json<GlProject>(await gl(c, `/projects/${projectRef(idOrPath)}`), "read the project");

export async function getBranchSha(c: GlClient, project: number, branch: string): Promise<string> {
  return (await json<{ commit: { id: string } }>(await gl(c, `/projects/${project}/repository/branches/${enc(branch)}`), "read the branch")).commit.id;
}

/** A file's text at a commit, or null when it is not there. */
export async function getFile(c: GlClient, project: number, path: string, ref: string): Promise<string | null> {
  const res = await gl(c, `/projects/${project}/repository/files/${enc(path)}/raw?ref=${enc(ref)}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new GitlabError(`GitLab read ${path} failed: ${res.status}`, res.status);
  return res.text();
}

/**
 * Every file of a commit with its git blob hash, as GitHub's tree lists them. Null when there are more than the pages
 * allow. Symlinks are listed too: the archive holds them as links, never as files, so they read as missing.
 */
export async function listTree(c: GlClient, project: number, sha: string): Promise<Map<string, string> | null> {
  const out = new Map<string, string>();
  for (let page = 1; page <= MAX_TREE_PAGES; page++) {
    const items = await json<Array<{ id: string; type: string; path: string }>>(
      await gl(c, `/projects/${project}/repository/tree?ref=${enc(sha)}&recursive=true&per_page=100&page=${page}`),
      "list files",
    );
    for (const t of items) if (t.type === "blob") out.set(t.path, t.id);
    if (items.length < 100) return out;
  }
  return null;
}

export async function fetchArchive(c: GlClient, project: number, sha: string): Promise<ReadableStream<Uint8Array>> {
  const res = await gl(c, `/projects/${project}/repository/archive.tar.gz?sha=${enc(sha)}`, { headers: { accept: "application/gzip" } });
  if (!res.ok || !res.body) throw new GitlabError(`GitLab archive failed: ${res.status}`, res.status);
  return res.body;
}

export async function getMergeBase(c: GlClient, project: number, a: string, b: string): Promise<string> {
  return (await json<{ id: string }>(await gl(c, `/projects/${project}/repository/merge_base?refs[]=${enc(a)}&refs[]=${enc(b)}`), "find the merge base")).id;
}

export interface GlMergeRequest {
  iid: number;
  title: string;
  state: string;
  sha: string;
  source_branch: string;
  target_branch: string;
  web_url: string;
  description?: string | null;
  author: { id: number; username: string };
}

export const getMergeRequest = async (c: GlClient, project: number, iid: number) =>
  json<GlMergeRequest>(await gl(c, `/projects/${project}/merge_requests/${iid}`), "read the merge request");

/** A commit status. GitLab has no "error": a check that could not run fails, and says so. */
export async function setStatus(c: GlClient, project: number, sha: string, name: string, state: "pending" | "running" | "success" | "failed", description: string, targetUrl?: string): Promise<void> {
  const res = await gl(c, `/projects/${project}/statuses/${enc(sha)}`, {
    method: "POST",
    body: JSON.stringify({ name, state, description: description.slice(0, 255), ...(targetUrl ? { target_url: targetUrl } : {}) }),
  });
  // GitLab refuses a status that is already in that state for that commit; that is not a failure.
  if (!res.ok && res.status !== 400) throw new GitlabError(`GitLab status failed: ${res.status}`, res.status);
}

export async function createNote(c: GlClient, project: number, iid: number, body: string): Promise<number> {
  return (await json<{ id: number }>(await gl(c, `/projects/${project}/merge_requests/${iid}/notes`, { method: "POST", body: JSON.stringify({ body }) }), "comment")).id;
}

/** False when the note no longer exists. */
export async function updateNote(c: GlClient, project: number, iid: number, id: number, body: string): Promise<boolean> {
  const res = await gl(c, `/projects/${project}/merge_requests/${iid}/notes/${id}`, { method: "PUT", body: JSON.stringify({ body }) });
  if (res.status === 404) return false;
  if (!res.ok) throw new GitlabError(`GitLab edit comment failed: ${res.status}`, res.status);
  return true;
}

interface GlMember {
  id?: unknown;
  access_level?: unknown;
  membership_state?: unknown;
}

/** The level of a membership that is this person's and in force, otherwise 0. One that awaits approval gives nothing yet. */
const levelOf = (m: GlMember, userId: number) =>
  m.id === userId && typeof m.access_level === "number" && (m.membership_state === undefined || m.membership_state === "active") ? m.access_level : 0;

/** Someone's access level on the project, with what they inherit: 30 is Developer, 40 Maintainer, 50 Owner. 0 when not a member. */
export async function accessLevel(c: GlClient, project: number, userId: number): Promise<number> {
  const res = await gl(c, `/projects/${project}/members/all/${userId}`);
  if (res.status === 404) return 0;
  return levelOf(await json<GlMember>(res, "read the member"), userId);
}

/**
 * Whether someone is a direct member of a group, given by its path. Only direct members: the members a group inherits are
 * those of every group above it. False for a group the token is not shown, such as a private one its bot user is not in.
 */
export async function inGroup(c: GlClient, path: string, userId: number): Promise<boolean> {
  const res = await gl(c, `/groups/${enc(path)}/members/${userId}`);
  if ([401, 403, 404].includes(res.status)) return false;
  return levelOf(await json<GlMember>(res, "read the group's member"), userId) > 0;
}

/** Whether a username is one GitLab gives the bot user of a project or group access token. */
export const isTokenUser = (username: string) => /^(project|group)_\d+_bot/i.test(username);

/**
 * The username of a user who is a person, as GitLab says right now, or null. Project and group access tokens, and
 * service accounts, are bot users that can hold a role and approve, so they are refused, as GitHub's bots are. Anything
 * GitLab does not answer plainly, such as a failed lookup or another user's record, is not a person.
 */
export async function humanUsername(c: GlClient, userId: number): Promise<string | null> {
  try {
    const res = await gl(c, `/users/${userId}`);
    if (!res.ok) return null;
    const u = (await res.json()) as { id?: unknown; username?: unknown; bot?: unknown; state?: unknown };
    if (u.id !== userId || typeof u.username !== "string" || !u.username) return null;
    if (u.bot === true || isTokenUser(u.username)) return null;
    return u.state === undefined || u.state === "active" ? u.username : null;
  } catch {
    return null;
  }
}

/** The messages and authors of a merge request's newest 100 commits, to tell which coding agent wrote them. One request. */
export async function listMrCommits(c: GlClient, project: number, iid: number): Promise<Array<{ message: string; author: string }>> {
  const items = await json<Array<{ message?: string; author_name?: string; author_email?: string }>>(await gl(c, `/projects/${project}/merge_requests/${iid}/commits?per_page=100`), "list commits");
  return items.map((x) => ({ message: x.message ?? "", author: `${x.author_name ?? ""} <${x.author_email ?? ""}>` }));
}

export async function createHook(c: GlClient, project: number, url: string, secret: string): Promise<number> {
  const res = await gl(c, `/projects/${project}/hooks`, {
    method: "POST",
    body: JSON.stringify({ url, token: secret, merge_requests_events: true, push_events: true, enable_ssl_verification: true }),
  });
  return (await json<{ id: number }>(res, "create the webhook")).id;
}

export async function deleteHook(c: GlClient, project: number, id: number): Promise<void> {
  const res = await gl(c, `/projects/${project}/hooks/${id}`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw new GitlabError(`GitLab delete webhook failed: ${res.status}`, res.status);
}

/** The diff of a merge request, file by file, in the shape the advisory review reads. */
export async function listMrDiffs(c: GlClient, project: number, iid: number): Promise<GhPullFile[]> {
  const out: GhPullFile[] = [];
  for (let page = 1; page <= 30; page++) {
    const items = await json<Array<{ new_path: string; diff: string; deleted_file?: boolean; new_file?: boolean }>>(
      await gl(c, `/projects/${project}/merge_requests/${iid}/diffs?per_page=100&page=${page}`),
      "list changed files",
    );
    for (const d of items) out.push({ filename: d.new_path, status: d.deleted_file ? "removed" : d.new_file ? "added" : "modified", patch: d.diff } as GhPullFile);
    if (items.length < 100) break;
  }
  return out;
}
