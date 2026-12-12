import { CONTRACT_UNREADABLE, MAX_CONTRACT_BYTES } from "@voxium/core";
import { b64urlEncode } from "./crypto";

const API = "https://api.github.com";
const UA = "voxium-platform";

function pemToDer(pem: string): Uint8Array {
  const body = pem
    .replace(/\\n/g, "\n")
    .replace(/-----[A-Z ]+-----/g, "")
    .replace(/\s+/g, "");
  return Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
}

function derLength(n: number): number[] {
  if (n < 0x80) return [n];
  const bytes: number[] = [];
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return [0x80 | bytes.length, ...bytes];
}

/** GitHub issues PKCS1 keys. WebCrypto wants PKCS8, so wrap the RSA key. */
export function pkcs1ToPkcs8(pkcs1: Uint8Array): Uint8Array {
  const rsaAlg = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const octet = [0x04, ...derLength(pkcs1.length)];
  const inner = [0x02, 0x01, 0x00, ...rsaAlg, ...octet];
  const total = inner.length + pkcs1.length;
  return Uint8Array.from([0x30, ...derLength(total), ...inner, ...pkcs1]);
}

async function importPrivateKey(pem: string): Promise<CryptoKey> {
  let der = pemToDer(pem);
  if (pem.includes("BEGIN RSA PRIVATE KEY")) der = pkcs1ToPkcs8(der);
  return crypto.subtle.importKey("pkcs8", der as BufferSource, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
}

/** Short lived JWT that authenticates as the GitHub App itself. */
export async function createAppJwt(appId: string, privateKeyPem: string, now = Date.now()): Promise<string> {
  const iat = Math.floor(now / 1000) - 60;
  const head = b64urlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const body = b64urlEncode(JSON.stringify({ iat, exp: iat + 9 * 60, iss: appId }));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", await importPrivateKey(privateKeyPem), new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64urlEncode(new Uint8Array(sig))}`;
}

export interface GithubAuthConfig {
  appId: string;
  privateKey: string;
}

export async function gh(token: string, path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(path.startsWith("http") ? path : `${API}${path}`, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": UA,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
  });
}

export async function ok<T>(res: Response, what: string): Promise<T> {
  if (!res.ok) throw new Error(`GitHub ${what} failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as T;
}

export async function getInstallationToken(cfg: GithubAuthConfig, installationId: number): Promise<string> {
  const jwt = await createAppJwt(cfg.appId, cfg.privateKey);
  const res = await gh(jwt, `/app/installations/${installationId}/access_tokens`, { method: "POST" });
  return (await ok<{ token: string }>(res, "installation token")).token;
}

export interface GhRepo {
  id: number;
  full_name: string;
  default_branch: string;
  private: boolean;
  archived?: boolean;
}

export async function listInstallationRepos(token: string): Promise<GhRepo[]> {
  const out: GhRepo[] = [];
  for (let page = 1; page <= 10; page++) {
    const data = await ok<{ repositories: GhRepo[] }>(
      await gh(token, `/installation/repositories?per_page=100&page=${page}`),
      "list repositories",
    );
    out.push(...data.repositories);
    if (data.repositories.length < 100) break;
  }
  return out;
}

export interface GhInstallation {
  id: number;
  app_id: number;
  suspended_at: string | null;
  account: { id: number; login: string; type: string };
}

/** Every installation the signed in user can reach. Throws rather than returning part of the list. */
export async function listUserInstallations(userToken: string): Promise<GhInstallation[]> {
  const out: GhInstallation[] = [];
  for (let page = 1; page <= 10; page++) {
    const { installations } = await ok<{ installations: GhInstallation[] }>(
      await gh(userToken, `/user/installations?per_page=100&page=${page}`),
      "list installations",
    );
    out.push(...installations);
    if (installations.length < 100) return out;
  }
  throw new Error("GitHub list installations failed: too many to read");
}

export interface GhUserRepo extends GhRepo {
  permissions?: { admin?: boolean; maintain?: boolean; push?: boolean; pull?: boolean };
}

/** Repos of an installation that the signed in user can open. Stops at 3000, which only ever shows less. */
export async function listUserRepos(userToken: string, installationId: number): Promise<GhUserRepo[]> {
  const out: GhUserRepo[] = [];
  for (let page = 1; page <= 30; page++) {
    const { repositories } = await ok<{ repositories: GhUserRepo[] }>(
      await gh(userToken, `/user/installations/${installationId}/repositories?per_page=100&page=${page}`),
      "list user repositories",
    );
    out.push(...repositories);
    if (repositories.length < 100) break;
  }
  return out;
}

/** Download a repo tarball at a ref. Returns the gzip stream, following GitHub's redirect. */
export async function fetchTarball(token: string, fullName: string, ref: string): Promise<ReadableStream<Uint8Array>> {
  const res = await gh(token, `/repos/${fullName}/tarball/${encodeURIComponent(ref)}`, { redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`GitHub tarball failed: ${res.status}`);
  return res.body;
}

export async function getFileAtRef(token: string, fullName: string, path: string, ref: string): Promise<string | null> {
  const res = await gh(token, `/repos/${fullName}/contents/${path}?ref=${encodeURIComponent(ref)}`, {
    headers: { Accept: "application/vnd.github.raw+json" },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub contents failed: ${res.status}`);
  return res.text();
}

/**
 * A contract file at a commit: its text, or CONTRACT_UNREADABLE and its blob hash when it is larger than GitHub sends
 * inline (1 MB), is not a plain file or is not UTF-8. Null when there is no such file. GitHub follows a link inside the
 * repository, so the hash is that of what the link points to.
 */
export async function getContractAtRef(token: string, fullName: string, path: string, ref: string): Promise<string | null> {
  const res = await gh(token, `/repos/${fullName}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(ref)}`);
  if (res.status === 404) return null;
  const data = await ok<{ type?: string; sha?: string; encoding?: string; content?: string } | unknown[]>(res, "read contract");
  if (Array.isArray(data)) return `${CONTRACT_UNREADABLE}directory`;
  const sha = typeof data.sha === "string" ? data.sha : "unknown";
  if (data.type !== "file" || data.encoding !== "base64" || typeof data.content !== "string") return `${CONTRACT_UNREADABLE}${sha}`;
  try {
    const bin = atob(data.content.replace(/\s+/g, ""));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    if (bytes.length > MAX_CONTRACT_BYTES) return `${CONTRACT_UNREADABLE}${sha}`;
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return `${CONTRACT_UNREADABLE}${sha}`;
  }
}

/** Commit a branch points at. Uses the full branch ref, so a tag with the same name cannot stand in for it. */
export async function getBranchSha(token: string, fullName: string, branch: string): Promise<string> {
  const ref = branch.split("/").map(encodeURIComponent).join("/");
  const data = await ok<{ object: { sha: string } }>(await gh(token, `/repos/${fullName}/git/ref/heads/${ref}`), "read branch");
  return data.object.sha;
}

/** The commit where head branched off base. */
export async function getMergeBase(token: string, fullName: string, baseSha: string, headSha: string): Promise<string> {
  const data = await ok<{ merge_base_commit: { sha: string } }>(
    await gh(token, `/repos/${fullName}/compare/${baseSha}...${headSha}?per_page=1`),
    "compare",
  );
  return data.merge_base_commit.sha;
}

/**
 * Every file in a commit with its git blob hash, or null when GitHub cannot list them all. The tarball alone
 * is not proof of what a commit holds: .gitattributes can remove files from it or change their contents.
 */
export async function listTree(token: string, fullName: string, sha: string): Promise<Map<string, string> | null> {
  const data = await ok<{ truncated: boolean; tree: Array<{ path: string; type: string; sha: string }> }>(
    await gh(token, `/repos/${fullName}/git/trees/${sha}?recursive=1`),
    "list files",
  );
  return data.truncated ? null : new Map(data.tree.filter((t) => t.type === "blob").map((t) => [t.path, t.sha]));
}

export interface GhReview {
  user: { id: number; login: string; type: string } | null;
  state: string;
  commit_id: string | null;
  body?: string | null;
}

/** All reviews, oldest first. Throws rather than returning part of a very long list. */
export async function listReviews(token: string, fullName: string, number: number): Promise<GhReview[]> {
  const out: GhReview[] = [];
  for (let page = 1; page <= 10; page++) {
    const data = await ok<GhReview[]>(
      await gh(token, `/repos/${fullName}/pulls/${number}/reviews?per_page=100&page=${page}`),
      "list reviews",
    );
    out.push(...data);
    if (data.length < 100) return out;
  }
  throw new Error("GitHub list reviews failed: too many reviews to read");
}

export interface GhPull {
  number: number;
  title: string;
  state: "open" | "closed";
  merged: boolean;
  html_url: string;
  user: { id: number; login: string };
  head: { sha: string; ref?: string };
  base: { ref: string; sha: string };
}

/** A pull request as it is now, or null when it does not exist. */
export async function getPull(token: string, fullName: string, number: number): Promise<GhPull | null> {
  const res = await gh(token, `/repos/${fullName}/pulls/${number}`);
  if (res.status === 404) return null;
  return ok<GhPull>(res, "read pull request");
}

/** True only when the organization has exactly this one member. */
export async function isOnlyMember(token: string, org: string, githubId: number): Promise<boolean> {
  const members = await ok<Array<{ id: number }>>(await gh(token, `/orgs/${encodeURIComponent(org)}/members?per_page=2`), "list members");
  return members.length === 1 && members[0].id === githubId;
}

export async function setCommitStatus(
  token: string,
  fullName: string,
  sha: string,
  context: string,
  state: "success" | "failure" | "pending" | "error",
  description: string,
  targetUrl?: string,
): Promise<void> {
  const res = await gh(token, `/repos/${fullName}/statuses/${sha}`, {
    method: "POST",
    body: JSON.stringify({
      state,
      context,
      description: description.slice(0, 140),
      ...(targetUrl ? { target_url: targetUrl } : {}),
    }),
  });
  if (!res.ok) throw new Error(`GitHub status failed: ${res.status}`);
}

export interface SetupPrResult {
  url: string;
  number: number;
  branch: string;
  reused: boolean;
  /** The commit Voxium wrote, which the branch points at. */
  commit: string;
}

/** The branch of a fresh pull request exists already, so someone else may have made it. */
export class BranchExistsError extends Error {}

/**
 * Create (or update) a branch with the given files and open a pull request. Never pushes to the default branch.
 * With fresh, a branch that exists already is an error, so a branch or pull request someone prepared is never reused.
 */
export async function createSetupPr(
  token: string,
  fullName: string,
  defaultBranch: string,
  files: Record<string, string>,
  pr: { title: string; body: string; branch?: string; fresh?: boolean; baseSha?: string },
): Promise<SetupPrResult> {
  const branch = pr.branch ?? "voxium/setup";
  // Files planned on one commit go on top of that commit. On whatever the branch points at by now they could quietly
  // undo what was merged in between.
  const base = pr.baseSha
    ? { object: { sha: pr.baseSha } }
    : await ok<{ object: { sha: string } }>(await gh(token, `/repos/${fullName}/git/ref/heads/${encodeURIComponent(defaultBranch)}`), "read default branch");
  const baseCommit = await ok<{ tree: { sha: string } }>(
    await gh(token, `/repos/${fullName}/git/commits/${base.object.sha}`),
    "read base commit",
  );
  const tree = await ok<{ sha: string }>(
    await gh(token, `/repos/${fullName}/git/trees`, {
      method: "POST",
      body: JSON.stringify({
        base_tree: baseCommit.tree.sha,
        tree: Object.entries(files).map(([path, content]) => ({ path, mode: "100644", type: "blob", content })),
      }),
    }),
    "create tree",
  );
  const commit = await ok<{ sha: string }>(
    await gh(token, `/repos/${fullName}/git/commits`, {
      method: "POST",
      body: JSON.stringify({ message: pr.title, tree: tree.sha, parents: [base.object.sha] }),
    }),
    "create commit",
  );

  const refRes = await gh(token, `/repos/${fullName}/git/refs`, {
    method: "POST",
    body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: commit.sha }),
  });
  if (refRes.status === 422 && pr.fresh) {
    throw new BranchExistsError(`GitHub create branch failed: ${branch} exists`);
  } else if (refRes.status === 422) {
    // Branch exists from an earlier attempt: move it to the new commit.
    await ok(
      await gh(token, `/repos/${fullName}/git/refs/heads/${branch}`, {
        method: "PATCH",
        body: JSON.stringify({ sha: commit.sha, force: true }),
      }),
      "update setup branch",
    );
  } else if (!refRes.ok) {
    throw new Error(`GitHub create branch failed: ${refRes.status}`);
  }

  const owner = fullName.split("/")[0];
  // A branch that did not exist has no pull request yet.
  const existing = pr.fresh
    ? []
    : await ok<Array<{ html_url: string; number: number }>>(
        await gh(token, `/repos/${fullName}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`),
        "find existing pull request",
      );
  if (existing.length) {
    // Its files were just replaced, so what it says about them has to be as well.
    await ok(
      await gh(token, `/repos/${fullName}/pulls/${existing[0].number}`, {
        method: "PATCH",
        body: JSON.stringify({ title: pr.title, body: pr.body }),
      }),
      "update pull request",
    );
    return { url: existing[0].html_url, number: existing[0].number, branch, reused: true, commit: commit.sha };
  }

  const created = await ok<{ html_url: string; number: number }>(
    await gh(token, `/repos/${fullName}/pulls`, {
      method: "POST",
      body: JSON.stringify({ title: pr.title, head: branch, base: defaultBranch, body: pr.body }),
    }),
    "create pull request",
  );
  return { url: created.html_url, number: created.number, branch, reused: false, commit: commit.sha };
}

async function done(res: Response, what: string): Promise<void> {
  if (!res.ok) throw new Error(`GitHub ${what} failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
}

export async function createIssueComment(token: string, fullName: string, number: number, body: string): Promise<number> {
  const res = await gh(token, `/repos/${fullName}/issues/${number}/comments`, { method: "POST", body: JSON.stringify({ body }) });
  return (await ok<{ id: number }>(res, "create comment")).id;
}

/** False when the comment no longer exists. */
export async function updateIssueComment(token: string, fullName: string, id: number, body: string): Promise<boolean> {
  const res = await gh(token, `/repos/${fullName}/issues/comments/${id}`, { method: "PATCH", body: JSON.stringify({ body }) });
  if (res.status === 404) return false;
  await done(res, "update comment");
  return true;
}

export async function deleteIssueComment(token: string, fullName: string, id: number): Promise<void> {
  const res = await gh(token, `/repos/${fullName}/issues/comments/${id}`, { method: "DELETE" });
  if (res.status !== 404) await done(res, "delete comment");
}

export interface GhPullFile {
  filename: string;
  /** "added", "modified", "renamed" and others. */
  status: string;
  /** Missing for binary and very large changes. */
  patch?: string;
}

export async function listPullFiles(token: string, fullName: string, number: number): Promise<GhPullFile[]> {
  const out: GhPullFile[] = [];
  for (let page = 1; page <= 30; page++) {
    const files = await ok<GhPullFile[]>(await gh(token, `/repos/${fullName}/pulls/${number}/files?per_page=100&page=${page}`), "list changed files");
    out.push(...files);
    if (files.length < 100) break;
  }
  return out;
}

export interface GhCommitPerson {
  id: number;
  login: string;
}

/**
 * The GitHub accounts that wrote or committed each commit of a pull request. Null when it has more commits than one page
 * shows, or when a commit names someone GitHub cannot match to an account, so that nobody can be left out unseen.
 */
export async function listPullCommitPeople(token: string, fullName: string, number: number): Promise<GhCommitPerson[] | null> {
  type Person = { id: number; login: string } | null;
  const commits = await ok<Array<{ author: Person; committer: Person }>>(
    await gh(token, `/repos/${fullName}/pulls/${number}/commits?per_page=100`),
    "list commits",
  );
  if (commits.length >= 100) return null;
  const people = new Map<number, GhCommitPerson>();
  for (const c of commits) {
    for (const p of [c.author, c.committer]) {
      if (!p || typeof p.id !== "number") return null;
      people.set(p.id, { id: p.id, login: p.login });
    }
  }
  return [...people.values()];
}

/**
 * The messages of a pull request's first 100 commits and the logins GitHub matched their authors to, to tell which
 * coding agent wrote them. One request: a longer pull request is told from those.
 */
export async function listPullCommitMessages(token: string, fullName: string, number: number): Promise<Array<{ message: string; authorLogin: string | null }>> {
  const commits = await ok<Array<{ commit?: { message?: string }; author: { login: string } | null }>>(
    await gh(token, `/repos/${fullName}/pulls/${number}/commits?per_page=100`),
    "list commits",
  );
  return commits.map((c) => ({ message: c.commit?.message ?? "", authorLogin: c.author?.login ?? null }));
}

/** Several inline comments at once, so people get one notification. It is a comment, never an approval or a block. */
export async function createReview(
  token: string,
  fullName: string,
  number: number,
  review: { commit_id: string; body: string; comments: Array<{ path: string; line: number; side: "RIGHT"; body: string }> },
): Promise<number> {
  const res = await gh(token, `/repos/${fullName}/pulls/${number}/reviews`, { method: "POST", body: JSON.stringify({ ...review, event: "COMMENT" }) });
  return (await ok<{ id: number }>(res, "create review")).id;
}

export async function listReviewComments(token: string, fullName: string, number: number, reviewId: number): Promise<Array<{ id: number; body: string }>> {
  return ok(await gh(token, `/repos/${fullName}/pulls/${number}/reviews/${reviewId}/comments?per_page=100`), "list review comments");
}

/** False when the comment no longer exists. */
export async function updateReviewComment(token: string, fullName: string, id: number, body: string): Promise<boolean> {
  const res = await gh(token, `/repos/${fullName}/pulls/comments/${id}`, { method: "PATCH", body: JSON.stringify({ body }) });
  if (res.status === 404) return false;
  await done(res, "update review comment");
  return true;
}
