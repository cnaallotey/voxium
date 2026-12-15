import { BitbucketError, getMergeBase, getRepository, isRepoSlug, isWorkspaceSlug, listPrCommits, type BbClient, type BbPrCommit, type BbPullRequest } from "./bitbucket";

/**
 * Pull requests from forks. A fork is a repository of its own, so its commits are read from it, with the same token and
 * only when Bitbucket lets that token read it: a workspace access token reads the forks inside its workspace, while a
 * repository access token reads its own repository and nothing else. The rules, the approvals and the place where the
 * pull request branched off always come from the connected repository, never from the fork.
 */

/** The client the head of a pull request is read with, or why it cannot be read. */
export type PrSource = { ok: true; c: BbClient; fork: boolean } | { ok: false; reason: string };

const NO_ACCESS =
  "Voxium's token cannot read the fork this pull request comes from. A repository access token reads only its own repository; a workspace access token also reads the forks inside its workspace. Push the branch to this repository to have it checked.";

export async function openSource(c: BbClient, repoUuid: string, pr: BbPullRequest): Promise<PrSource> {
  const from = pr.source.repository;
  if (from?.uuid === repoUuid) return { ok: true, c, fork: false };
  // Without a repository, nothing says where the commits are.
  if (!from?.uuid) return { ok: false, reason: "The fork this pull request comes from no longer exists, so its code cannot be read." };
  const [workspace, slug, ...rest] = (from.full_name ?? "").split("/");
  if (rest.length || !isWorkspaceSlug(workspace ?? "") || !isRepoSlug(slug ?? "")) return { ok: false, reason: NO_ACCESS };
  const fork: BbClient = { token: c.token, workspace, repo: from.uuid, fullName: `${workspace}/${slug}` };
  try {
    const now = await getRepository(fork);
    return now.uuid === from.uuid ? { ok: true, c: { ...fork, fullName: now.full_name }, fork: true } : { ok: false, reason: NO_ACCESS };
  } catch (err) {
    if (err instanceof BitbucketError && [401, 403, 404].includes(err.status)) return { ok: false, reason: NO_ACCESS };
    console.error("voxium could not read a bitbucket fork", from.full_name, (err as Error).message);
    return { ok: false, reason: "Bitbucket could not say whether Voxium may read the fork this pull request comes from. It is tried again on the next push." };
  }
}

/** The most pages of 100 commits a pull request from a fork may have: a Worker makes at most 50 requests a run. */
const COMMIT_PAGES = 3;
/** The most places a branch may have been brought up to date from before finding the newest takes too many requests. */
const MAX_BOUNDARY = 5;
const isFullHash = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{40,64}$/.test(s);

/**
 * Where a fork's pull request branched off. Neither repository has the commits of both, so Bitbucket cannot be asked:
 * it is the newest parent of the pull request's commits that is not one of them. Each such parent must be in the
 * history of the base branch, which the connected repository confirms. Without that, a list that came back short would
 * name one of the author's own commits, and what they did to the rules before it would go unseen. Throws when it cannot
 * be told.
 */
export async function forkMergeBase(c: BbClient, prId: number, baseSha: string, headSha: string): Promise<{ sha: string; commits: BbPrCommit[] }> {
  const commits = await listPrCommits(c, prId, COMMIT_PAGES);
  if (!commits) throw new Error("the pull request has too many commits");
  const own = new Set(commits.map((x) => x.hash));
  if (!own.has(headSha)) throw new Error("the pull request's commits do not include its head");
  const parents = new Set<string>();
  for (const x of commits) {
    if (!isFullHash(x.hash) || !Array.isArray(x.parents)) throw new Error("a commit of the pull request does not say its parents");
    for (const p of x.parents) {
      if (!isFullHash(p.hash)) throw new Error("a commit of the pull request does not say its parents");
      if (!own.has(p.hash)) parents.add(p.hash);
    }
  }
  if (!parents.size || parents.size > MAX_BOUNDARY) throw new Error("where the pull request branched off cannot be told");
  let newest: string | null = null;
  for (const p of parents) {
    if ((await getMergeBase(c, baseSha, p)) !== p) throw new Error("the pull request's history is not that of the base branch");
    if (newest === null || (await getMergeBase(c, newest, p)) === newest) newest = p;
  }
  return { sha: newest!, commits };
}
