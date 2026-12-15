import type { DiffFile } from "@voxium/core";
import { verifyWebhookSignature } from "./crypto";

/**
 * Bitbucket Cloud's REST API, for the repositories connected with a repository or workspace access token. Every call
 * goes to Bitbucket's own hosts, has a timeout, and follows no redirect it was not expecting. The helpers that build
 * payloads and read webhooks are kept pure, so they can be tested without Bitbucket.
 */

export const API = "https://api.bitbucket.org/2.0";
export const WEB = "https://bitbucket.org";
const TIMEOUT_MS = 20_000;
/** The most pages of 100 entries a tree listing may take before the repository counts as too large. */
const MAX_TREE_PAGES = 300;

export class BitbucketError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

export const isWorkspaceSlug = (s: string) => /^[A-Za-z0-9][A-Za-z0-9_-]{0,61}$/.test(s);
export const isRepoSlug = (s: string) => /^[A-Za-z0-9_.-]{1,100}$/.test(s) && !/^\.+$/.test(s);
export const isAccessToken = (t: string) => /^[A-Za-z0-9_=+/.-]{20,500}$/.test(t);

export interface BbClient {
  token: string;
  workspace: string;
  /** The repository's slug or its {uuid}: the uuid survives a rename. */
  repo: string;
  /** workspace/slug, for the website's downloads, which know no uuid. */
  fullName: string;
}

const enc = encodeURIComponent;
const repoPath = (c: BbClient) => `/repositories/${enc(c.workspace)}/${enc(c.repo)}`;

async function bb(c: Pick<BbClient, "token">, path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${API}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${c.token}`, accept: "application/json", ...(init.body ? { "content-type": "application/json" } : {}), ...(init.headers ?? {}) },
    redirect: init.redirect ?? "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

async function json<T>(res: Response, what: string): Promise<T> {
  if (!res.ok) throw new BitbucketError(`Bitbucket ${what} failed: ${res.status}`, res.status);
  return (await res.json()) as T;
}

export interface BbRepository {
  uuid: string;
  full_name: string;
  is_private: boolean;
  mainbranch?: { name: string } | null;
}

export const getRepository = async (c: BbClient) => json<BbRepository>(await bb(c, repoPath(c)), "read the repository");

export async function getBranchSha(c: BbClient, branch: string): Promise<string> {
  return (await json<{ target: { hash: string } }>(await bb(c, `${repoPath(c)}/refs/branches/${enc(branch)}`), "read the branch")).target.hash;
}

/** The full hash of a commit: pull requests and their webhooks name it by a short one. */
export async function getCommitSha(c: BbClient, rev: string): Promise<string> {
  return (await json<{ hash: string }>(await bb(c, `${repoPath(c)}/commit/${enc(rev)}`), "read the commit")).hash;
}

export async function getMergeBase(c: BbClient, a: string, b: string): Promise<string> {
  return (await json<{ hash: string }>(await bb(c, `${repoPath(c)}/merge-base/${enc(`${a}..${b}`)}`), "find the merge base")).hash;
}

/** A file's text at a commit, or null when it is not there, or is a folder. */
export async function getFile(c: BbClient, path: string, ref: string): Promise<string | null> {
  const res = await bb(c, `${repoPath(c)}/src/${enc(ref)}/${path.split("/").map(enc).join("/")}`, { headers: { accept: "*/*" } });
  if (res.status === 404) return null;
  if (!res.ok) throw new BitbucketError(`Bitbucket read ${path} failed: ${res.status}`, res.status);
  const text = await res.text();
  // A folder is answered with its listing.
  if ((res.headers.get("content-type") ?? "").includes("application/json") && isListing(text)) return null;
  return text;
}

function isListing(text: string): boolean {
  try {
    const v = JSON.parse(text) as { values?: unknown; pagelen?: unknown };
    return Array.isArray(v.values) && typeof v.pagelen === "number";
  } catch {
    return false;
  }
}

interface TreeEntry {
  type: string;
  path: string;
  size?: number;
}

/**
 * Every file of a commit with its size in bytes. Bitbucket gives no blob hashes, so the size is what an archive's copy
 * is compared with. Null when the repository has more files than the pages allow.
 */
export async function listTree(c: BbClient, sha: string): Promise<Map<string, number> | null> {
  const out = new Map<string, number>();
  let url: string | null = `${repoPath(c)}/src/${enc(sha)}/?max_depth=100&pagelen=100`;
  for (let page = 0; url && page < MAX_TREE_PAGES; page++) {
    const body: { values: TreeEntry[]; next?: string } = await json(await bb(c, url), "list files");
    for (const e of body.values) if (e.type === "commit_file") out.set(e.path, e.size ?? -1);
    url = body.next ? nextPath(body.next) : null;
  }
  return url ? null : out;
}

/** The path of Bitbucket's next page, which must stay on its API. */
export function nextPath(next: string): string | null {
  try {
    const u = new URL(next);
    if (u.origin !== new URL(API).origin || !u.pathname.startsWith("/2.0/")) return null;
    return `${u.pathname.slice("/2.0".length)}${u.search}`;
  } catch {
    return null;
  }
}

/** The commit as a tar.gz. Bitbucket may send the download on to its own file host, which gets no token. */
export async function fetchArchive(c: BbClient, sha: string): Promise<ReadableStream<Uint8Array>> {
  let res = await fetch(`${WEB}/${c.fullName.split("/").map(enc).join("/")}/get/${enc(sha)}.tar.gz`, {
    headers: { authorization: `Bearer ${c.token}` },
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const to = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
  if (to) {
    const u = new URL(to, WEB);
    if (u.protocol !== "https:" || !/(^|\.)bitbucket\.org$|^bbuseruploads\.s3\.amazonaws\.com$/.test(u.hostname)) throw new BitbucketError("Bitbucket sent the archive somewhere unexpected.");
    res = await fetch(u, { redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
  }
  if (!res.ok || !res.body) throw new BitbucketError(`Bitbucket archive failed: ${res.status}`, res.status);
  return res.body;
}

/**
 * The files of an archive that are exactly as committed, as far as their sizes tell: .gitattributes can make an archive
 * differ from the commit (export-subst, eol=crlf, working-tree-encoding). A copy with carriage returns added is taken
 * back without them. Anything else that does not match is left out, so it reads as a file that could not be read.
 */
export function asCommitted(files: Record<string, string>, sizes: ReadonlyMap<string, number>): Record<string, string> {
  const te = new TextEncoder();
  const out: Record<string, string> = {};
  for (const [p, text] of Object.entries(files)) {
    const want = sizes.get(p);
    if (want === undefined || want < 0) continue;
    if (te.encode(text).length === want) out[p] = text;
    else if (text.includes("\r\n") && te.encode(text.replace(/\r\n/g, "\n")).length === want) out[p] = text.replace(/\r\n/g, "\n");
  }
  return out;
}

export interface BbPullRequest {
  id: number;
  title: string;
  description?: string | null;
  state: string;
  author: { uuid: string; display_name?: string; nickname?: string; type?: string };
  /** repository is null when the pull request came from a fork that is gone. */
  source: { branch: { name: string }; commit: { hash: string }; repository?: { uuid?: string; full_name?: string } | null };
  destination: { branch: { name: string } };
}

export const getPullRequest = async (c: BbClient, id: number) => json<BbPullRequest>(await bb(c, `${repoPath(c)}/pullrequests/${id}`), "read the pull request");

export interface BbPrCommit {
  hash: string;
  message?: string;
  author?: { raw?: string };
  parents?: Array<{ hash: string }>;
}

/** The commits a pull request brings, newest first, at most `pages` of 100. Null when there are more. */
export async function listPrCommits(c: BbClient, id: number, pages: number): Promise<BbPrCommit[] | null> {
  const out: BbPrCommit[] = [];
  let url: string | null = `${repoPath(c)}/pullrequests/${id}/commits?pagelen=100`;
  for (let page = 0; url && page < pages; page++) {
    const body: { values: BbPrCommit[]; next?: string } = await json(await bb(c, url), "list the pull request's commits");
    out.push(...body.values);
    url = body.next ? nextPath(body.next) : null;
  }
  return url ? null : out;
}

/** The most of a pull request's diff that is read: far more than a review sends. */
const MAX_DIFF_BYTES = 4_000_000;

/** The diff of a pull request, file by file. Null when it is larger than Voxium reads. */
export async function getPrDiff(c: BbClient, id: number): Promise<DiffFile[] | null> {
  // Bitbucket answers with a redirect to the repository's diff of the two commits, which must stay on its API.
  const first = await bb(c, `${repoPath(c)}/pullrequests/${id}/diff`, { headers: { accept: "*/*" }, redirect: "manual" });
  let res = first;
  if (first.status >= 300 && first.status < 400) {
    const to = nextPath(new URL(first.headers.get("location") ?? "", API).href);
    if (!to) throw new BitbucketError("Bitbucket sent the diff somewhere unexpected.");
    res = await bb(c, to, { headers: { accept: "*/*" } });
  }
  if (!res.ok || !res.body) throw new BitbucketError(`Bitbucket read the diff failed: ${res.status}`, res.status);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (let size = 0; ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_DIFF_BYTES) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  return parseGitDiff(text + decoder.decode());
}

/** A path as a git diff header names it: "b/src/a.ts", or quoted with C escapes when it has unusual characters. */
function headerPath(raw: string): string | null {
  let s = raw.replace(/\t.*$/, "");
  if (s.startsWith('"')) {
    const bytes: number[] = [];
    const te = new TextEncoder();
    const short: Record<string, number> = { n: 10, t: 9, r: 13, a: 7, b: 8, f: 12, v: 11 };
    for (const m of s.slice(1, s.lastIndexOf('"')).matchAll(/\\([0-7]{3})|\\(.)|([^\\]+)/gsu)) {
      if (m[1]) bytes.push(parseInt(m[1], 8) & 255);
      else if (m[2]) bytes.push(...(m[2] in short ? [short[m[2]]] : te.encode(m[2])));
      else bytes.push(...te.encode(m[3]));
    }
    s = new TextDecoder().decode(new Uint8Array(bytes));
  }
  return s === "/dev/null" ? null : s.replace(/^[ab]\//, "");
}

/** The files of a git diff with their hunks. A file without hunks, such as a binary or a pure rename, has no patch. */
export function parseGitDiff(text: string): DiffFile[] {
  const out: DiffFile[] = [];
  // Every line of a hunk starts with a space, "+", "-" or "\\", so a line that starts with "diff --git " begins a file.
  for (const part of `\n${text}`.split("\ndiff --git ").slice(1)) {
    const lines = part.split("\n");
    const at = lines.findIndex((l) => l.startsWith("@@ "));
    const header = at < 0 ? lines : lines.slice(0, at);
    const path = (mark: string) => {
      const l = header.find((x) => x.startsWith(mark));
      return l ? headerPath(l.slice(mark.length)) : null;
    };
    const filename = path("+++ ") ?? path("--- ");
    if (!filename) continue;
    out.push({ filename, ...(at < 0 ? {} : { patch: lines.slice(at).join("\n").replace(/\n$/, "") }) });
  }
  return out;
}

export type StatusState = "pending" | "running" | "success" | "failed";

/** The build status key: one per target branch, so a new run replaces the old one rather than adding another. */
export function statusKey(target: string, defaultBranch: string): string {
  if (target === defaultBranch) return "voxium-rules";
  let h = 0;
  for (const ch of target) h = (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0;
  return `voxium-rules-${h.toString(36)}`;
}

/** The body of a commit build status. Bitbucket has no "pending" apart from in progress, and wants a link. */
export function statusPayload(s: { key: string; name: string; state: StatusState; description: string; url: string }) {
  const state = s.state === "success" ? "SUCCESSFUL" : s.state === "failed" ? "FAILED" : "INPROGRESS";
  return { key: s.key, name: s.name.slice(0, 255), state, description: s.description.slice(0, 255), url: s.url };
}

export async function setStatus(c: BbClient, sha: string, s: Parameters<typeof statusPayload>[0]): Promise<void> {
  const res = await bb(c, `${repoPath(c)}/commit/${enc(sha)}/statuses/build`, { method: "POST", body: JSON.stringify(statusPayload(s)) });
  if (!res.ok) throw new BitbucketError(`Bitbucket status failed: ${res.status}`, res.status);
}

/** Bitbucket keeps comments to about 32,000 characters. */
const MAX_COMMENT = 30_000;
export const commentPayload = (body: string) => ({ content: { raw: body.length > MAX_COMMENT ? `${body.slice(0, MAX_COMMENT)}\n\n…` : body } });

export async function createComment(c: BbClient, pr: number, body: string): Promise<number> {
  return (await json<{ id: number }>(await bb(c, `${repoPath(c)}/pullrequests/${pr}/comments`, { method: "POST", body: JSON.stringify(commentPayload(body)) }), "comment")).id;
}

/** False when the comment no longer exists. */
export async function updateComment(c: BbClient, pr: number, id: number, body: string): Promise<boolean> {
  const res = await bb(c, `${repoPath(c)}/pullrequests/${pr}/comments/${id}`, { method: "PUT", body: JSON.stringify(commentPayload(body)) });
  if (res.status === 404) return false;
  if (!res.ok) throw new BitbucketError(`Bitbucket edit comment failed: ${res.status}`, res.status);
  return true;
}

/**
 * Whether someone may approve a change to the rules: a person, as Bitbucket says right now, with the Admin permission on
 * the repository given to them. Access tokens act as app users, never people. Reading permissions takes the token's
 * Admin scope; without it, or for anything Bitbucket does not answer plainly, nobody may.
 */
export async function isRepoAdmin(c: BbClient, userUuid: string): Promise<boolean> {
  try {
    const user = await bb(c, `/users/${enc(userUuid)}`);
    if (!user.ok) return false;
    const u = (await user.json()) as { type?: unknown; uuid?: unknown };
    if (u.type !== "user" || u.uuid !== userUuid) return false;
    const perm = await bb(c, `${repoPath(c)}/permissions-config/users/${enc(userUuid)}`);
    if (!perm.ok) return false;
    return ((await perm.json()) as { permission?: unknown }).permission === "admin";
  } catch {
    return false;
  }
}

export const HOOK_EVENTS = ["repo:push", "pullrequest:created", "pullrequest:updated", "pullrequest:approved", "pullrequest:unapproved"];

export async function createHook(c: BbClient, url: string, secret: string): Promise<string> {
  const res = await bb(c, `${repoPath(c)}/hooks`, { method: "POST", body: JSON.stringify({ description: "Voxium", url, active: true, secret, events: HOOK_EVENTS }) });
  return (await json<{ uuid: string }>(res, "create the webhook")).uuid;
}

/** Have an existing webhook send every event Voxium acts on. Its secret is left out, which Bitbucket documents as left unchanged. */
export async function updateHookEvents(c: BbClient, uuid: string, url: string): Promise<void> {
  const res = await bb(c, `${repoPath(c)}/hooks/${enc(uuid)}`, { method: "PUT", body: JSON.stringify({ description: "Voxium", url, active: true, events: HOOK_EVENTS }) });
  if (!res.ok) throw new BitbucketError(`Bitbucket update webhook failed: ${res.status}`, res.status);
}

export async function deleteHook(c: BbClient, uuid: string): Promise<void> {
  const res = await bb(c, `${repoPath(c)}/hooks/${enc(uuid)}`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw new BitbucketError(`Bitbucket delete webhook failed: ${res.status}`, res.status);
}

/** Whether a delivery is signed with the repository's secret: X-Hub-Signature is sha256= and the HMAC of the body. */
export async function hookSignatureMatches(secret: string, body: string, header: string | null): Promise<boolean> {
  if (!header || header.length > 200) return false;
  return verifyWebhookSignature(secret, body, header);
}

export type BbEvent =
  | { kind: "pr"; action: "created" | "updated"; repoUuid: string; prId: number; head: string; target: string; fromFork: boolean }
  | { kind: "push"; repoUuid: string; branches: string[] }
  | { kind: "approval"; approved: boolean; repoUuid: string; prId: number; head: string; user: { uuid: string; name: string; type: string } }
  | { kind: "ignored" };

const isHash = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{7,64}$/.test(s);

/** A webhook delivery, by its X-Event-Key, as what Voxium acts on. Anything malformed is ignored. */
export function parseEvent(eventKey: string | null, payload: unknown): BbEvent {
  const ignored = { kind: "ignored" } as const;
  if (!payload || typeof payload !== "object") return ignored;
  const p = payload as {
    repository?: { uuid?: unknown };
    push?: { changes?: unknown };
    pullrequest?: { id?: unknown; source?: { commit?: { hash?: unknown }; repository?: { uuid?: unknown } }; destination?: { branch?: { name?: unknown } } };
    approval?: { user?: { uuid?: unknown; display_name?: unknown; nickname?: unknown; type?: unknown } };
  };
  const repoUuid = p.repository?.uuid;
  if (eventKey === "repo:push") {
    if (typeof repoUuid !== "string" || !Array.isArray(p.push?.changes)) return ignored;
    // new is null for a branch that was deleted, and has another type for a tag.
    const branches = (p.push.changes as Array<{ new?: { type?: unknown; name?: unknown } | null } | null>).flatMap((x) => (x?.new?.type === "branch" && typeof x.new.name === "string" ? [x.new.name] : []));
    return branches.length ? { kind: "push", repoUuid, branches } : ignored;
  }
  const pr = p.pullrequest;
  const head = pr?.source?.commit?.hash;
  if (typeof repoUuid !== "string" || !pr || !Number.isInteger(pr.id) || (pr.id as number) <= 0 || !isHash(head)) return ignored;
  const prId = pr.id as number;
  if (eventKey === "pullrequest:created" || eventKey === "pullrequest:updated") {
    const target = pr.destination?.branch?.name;
    if (typeof target !== "string" || !target) return ignored;
    const source = pr.source?.repository?.uuid;
    return { kind: "pr", action: eventKey === "pullrequest:created" ? "created" : "updated", repoUuid, prId, head, target, fromFork: typeof source === "string" && source !== repoUuid };
  }
  if (eventKey === "pullrequest:approved" || eventKey === "pullrequest:unapproved") {
    const u = p.approval?.user;
    if (!u || typeof u.uuid !== "string") return ignored;
    const name = typeof u.nickname === "string" ? u.nickname : typeof u.display_name === "string" ? u.display_name : u.uuid;
    return { kind: "approval", approved: eventKey === "pullrequest:approved", repoUuid, prId, head, user: { uuid: u.uuid, name, type: typeof u.type === "string" ? u.type : "" } };
  }
  return ignored;
}
