import {
  AGENT_FILES,
  ARCH_FILE_PATH,
  blocksToCompare,
  changedBlocks,
  CONTRACT_UNREADABLE,
  contractsOf,
  describeRuleChanges,
  expectedBlock,
  findContractChanges,
  findProtectedChanges,
  isConfigPath,
  PROTECTED_FILES,
  type FileMap,
  type ProtectedContents,
} from "@voxium/core";
import { MAX_REVIEWS_PER_DAY, type CallModel } from "./advisory";
import { checkPullRequest, parseArch, settleWarnings, wantFor, type PrCheckOutcome, type StoredOutcome } from "./analysis";
import { noteContributor } from "./billing";
import {
  asCommitted,
  BitbucketError,
  createComment,
  fetchArchive,
  getBranchSha,
  getCommitSha,
  getFile,
  getMergeBase,
  getPrDiff,
  getPullRequest,
  getRepository,
  isRepoAdmin,
  listPrCommits,
  listTree,
  setStatus,
  statusKey,
  updateComment,
  WEB,
  type BbClient,
  type BbPrCommit,
  type BbPullRequest,
  type StatusState,
} from "./bitbucket";
import { forkMergeBase, openSource } from "./bitbucket-fork";
import {
  bitbucketApprovals,
  claimBitbucketReview,
  getBitbucketComment,
  saveBitbucketCheck,
  setBitbucketComment,
  setBitbucketNames,
  type BitbucketRepoRow,
} from "./bitbucket-store";
import { detectAgent, type DetectedAgent } from "./coding-agents";
import { renderSummary } from "./comments";
import type { Env } from "./env";
import { runHostAdvisory } from "./host-advisory";
import { openText } from "./notify";
import { beginCheck, isLatestCheck } from "./store";
import { readTarGz } from "./tar";
import { emitEvent } from "./webhook-events";
import { checkData } from "./webhook-payloads";

export async function bitbucketClient(env: Env, repo: BitbucketRepoRow): Promise<BbClient> {
  const token = await openText(env.SESSION_SECRET, repo.token_enc, "bitbucket");
  if (!token) throw new Error("The repository's token cannot be read.");
  return { token, workspace: repo.workspace, repo: repo.repo_uuid, fullName: repo.full_name };
}

/** The repository with its name and main branch as Bitbucket has them now, which are kept. When Bitbucket cannot say, those on record. */
export async function refreshNames(env: Env, c: BbClient, repo: BitbucketRepoRow): Promise<{ repo: BitbucketRepoRow; c: BbClient }> {
  try {
    const now = await getRepository(c);
    const branch = now.mainbranch?.name;
    if (now.uuid !== repo.repo_uuid || !branch || (branch === repo.default_branch && now.full_name === repo.full_name)) return { repo, c };
    await setBitbucketNames(env.DB, repo.id, now.full_name, branch);
    return { repo: { ...repo, full_name: now.full_name, default_branch: branch }, c: { ...c, fullName: now.full_name } };
  } catch (err) {
    console.error("voxium could not read the bitbucket repository", repo.full_name, (err as Error).message);
    return { repo, c };
  }
}

/**
 * The checks of one commit are numbered, as a GitHub repository's are, so that a run that finishes late never replaces
 * the verdict of a newer one. GitLab projects take the negative of their id; Bitbucket repositories are numbered below
 * them, which neither can reach.
 */
const runKey = (repo: BitbucketRepoRow) => -(2_000_000_000 + repo.id);

export const statusName = (target: string, defaultBranch: string) => (target === defaultBranch ? "voxium/rules" : `voxium/rules (${target})`);

export async function readProtectedAt(c: BbClient, sha: string): Promise<ProtectedContents> {
  return Object.fromEntries(await Promise.all(PROTECTED_FILES.map(async (p) => [p, await getFile(c, p, sha)] as const)));
}

/** The files of a commit the filter wants, each only when its archive copy is as committed. */
export async function readCommit(c: BbClient, sha: string, tree: Map<string, number>, want: (p: string) => boolean): Promise<FileMap> {
  return asCommitted(await readTarGz(await fetchArchive(c, sha), { want: (p) => tree.has(p) && want(p) }), tree);
}

/** A path's text from a commit read with a filter: null when the commit has no such file, a marker when it could not be read. */
const fromRead = (tree: Map<string, number> | null, files: FileMap | null, p: string, label: string): string | null =>
  tree && !tree.has(p) ? null : files && Object.hasOwn(files, p) ? files[p] : `${CONTRACT_UNREADABLE}${label}`;

export interface BitbucketPrEvent {
  prId: number;
}

/** Said in the comment when the result of a fork's pull request has no build status. */
const NO_STATUS = "Bitbucket did not let Voxium's token put a build status on the fork's commit, so this comment is the only result. A restriction that needs a passed build does not count it.";

/** Which coding agent opened the pull request, for the Coding agents report. When its commits cannot be read, the agent is told without them. */
async function pullAgent(c: BbClient, pr: BbPullRequest, known: BbPrCommit[] | null): Promise<DetectedAgent> {
  const commits = known ?? (await listPrCommits(c, pr.id, 1).catch(() => null));
  return detectAgent({
    bot: pr.author.type !== undefined && pr.author.type !== "user",
    headRef: pr.source.branch.name,
    body: pr.description,
    commits: commits?.map((x) => ({ message: x.message ?? "", author: x.author?.raw })),
  });
}

/**
 * Check a pull request and report it as a commit build status, judged by the rules of its target branch, as a GitHub
 * pull request is, with approvals of a change to the rules taken from Bitbucket for the exact commit. Code is read in
 * memory and dropped; only the result is kept. Anything that cannot be read is a failure that says so, never a pass.
 */
export async function runBitbucketPrCheck(env: Env, connected: BitbucketRepoRow, ev: BitbucketPrEvent, call?: CallModel | null): Promise<StoredOutcome | null> {
  const { repo, c } = await refreshNames(env, await bitbucketClient(env, connected), connected);
  const pr = await getPullRequest(c, ev.prId);
  if (pr.state !== "OPEN") return null;
  const pageUrl = `${env.APP_URL}/bitbucket/${repo.id}`;
  const post = async (kind: "summary" | "advisory", body: string) => {
    const row = await getBitbucketComment(env.DB, repo.id, pr.id, kind);
    if (!row || !(await updateComment(c, pr.id, row.comment_id, body))) await setBitbucketComment(env.DB, repo.id, pr.id, kind, await createComment(c, pr.id, body));
  };
  /** Say why there is no verdict, where a build status cannot. */
  const explain = (text: string) =>
    post("summary", `### ⚠️ Voxium: not checked\n\n${text}`).catch((err) => console.error("voxium could not comment on the bitbucket pull request", repo.full_name, (err as Error).message));
  // A fork is another repository, which the token may not be able to read: said, never passed.
  const source = await openSource(c, repo.repo_uuid, pr);
  if (!source.ok) {
    await explain(source.reason);
    return null;
  }
  const from = source.c;
  // The author counts as one of the organization's developers; access tokens act as app users.
  await noteContributor(env.DB, repo.org_id, `bitbucket:${pr.author.uuid}`, pr.author.type !== undefined && pr.author.type !== "user").catch(() => {});
  const headSha = await getCommitSha(from, pr.source.commit.hash);
  const target = pr.destination.branch.name;
  const name = statusName(target, repo.default_branch);
  const key = statusKey(target, repo.default_branch);
  // A fork's commit has its status in the fork, where the token may only read. The comment then carries the result.
  let refused = false;
  const status = async (state: StatusState, text: string) => {
    if (refused) return;
    try {
      await setStatus(from, headSha, { key, name, state, description: text, url: pageUrl });
    } catch (err) {
      if (!source.fork || !(err instanceof BitbucketError) || ![401, 403, 404].includes(err.status)) throw err;
      refused = true;
    }
  };
  let run: number;
  try {
    run = await beginCheck(env.DB, runKey(repo), headSha, name);
  } catch (err) {
    console.error("voxium bitbucket check could not start", repo.full_name, ev.prId, (err as Error).message);
    await status("failed", "Voxium could not complete the check. It runs again on the next push.").catch(() => {});
    return null;
  }
  /** Publish, unless a newer run of this commit has started: it knows more and publishes its own. */
  const publish = async (state: StatusState, text: string): Promise<boolean> => {
    if (!(await isLatestCheck(env.DB, runKey(repo), headSha, name, run))) return false;
    await status(state, text);
    return true;
  };

  /** Publish a failure that is not a verdict, and say it in the comment when the status was refused. */
  const stop = async (text: string): Promise<null> => {
    if ((await publish("failed", text)) && refused) await explain(`${text}\n\n${NO_STATUS}`);
    return null;
  };

  let outcome: PrCheckOutcome;
  let ruleChanges: string[] = [];
  let baseArch: ReturnType<typeof parseArch> = null;
  let commits: BbPrCommit[] | null = null;
  try {
    const baseSha = await getBranchSha(c, target);
    const base = await readProtectedAt(c, baseSha);
    if (!base[ARCH_FILE_PATH]) {
      // Into the main branch, silence would read as no objection, so it is said plainly, and never as a pass.
      return target === repo.default_branch ? await stop(`Voxium is not set up on ${target}: there is no voxium/architecture.json, so nothing was checked.`) : null;
    }
    baseArch = parseArch(base[ARCH_FILE_PATH]);
    if (!(await publish("running", "Voxium is checking the architecture."))) return null;
    let mergeBaseSha: string;
    if (source.fork) ({ sha: mergeBaseSha, commits } = await forkMergeBase(c, pr.id, baseSha, headSha));
    else mergeBaseSha = await getMergeBase(c, baseSha, headSha);
    const [mergeBase, head] = await Promise.all([mergeBaseSha === baseSha ? base : readProtectedAt(c, mergeBaseSha), readProtectedAt(from, headSha)]);
    const tree = await listTree(from, headSha);
    if (!tree) {
      // Without every path and its size, what the archive holds cannot be trusted, so nothing is judged.
      return await stop("The repository is too large for Bitbucket to list all of its files, so Voxium cannot check it.");
    }
    const baseTree = await listTree(c, mergeBaseSha);
    const contractPaths = contractsOf(base[ARCH_FILE_PATH]).map((d) => d.path);
    const want = wantFor(baseArch, head[ARCH_FILE_PATH]);
    const extra = (p: string) => contractPaths.includes(p) || (AGENT_FILES as readonly string[]).includes(p);
    const headFiles = await readCommit(from, headSha, tree, (p) => want(p) || extra(p));
    // Where the pull request branched off: the code, its config files, its contracts and agent files, in one archive.
    const earlier = baseTree ? await readCommit(c, mergeBaseSha, baseTree, (p) => want(p) || isConfigPath(p) || extra(p)) : null;

    const contracts = { base: {} as ProtectedContents, mergeBase: {} as ProtectedContents, head: {} as ProtectedContents };
    for (const p of contractPaths) {
      contracts.head[p] = fromRead(tree, headFiles, p, "head");
      contracts.mergeBase[p] = earlier ? fromRead(baseTree, earlier, p, "merge-base") : await getFile(c, p, mergeBaseSha);
      // The base only matters to see a change that is there already, so reading it can only ever take a label away.
      contracts.base[p] = contracts.head[p] === contracts.mergeBase[p] || baseSha === mergeBaseSha ? contracts.mergeBase[p] : await getFile(c, p, baseSha);
    }
    const headAgents: ProtectedContents = Object.fromEntries(AGENT_FILES.map((p) => [p, tree.has(p) ? (headFiles[p] ?? null) : null]));
    for (const p of [...contractPaths, ...AGENT_FILES]) if (!want(p)) delete headFiles[p];

    // A change to the Voxium block of the agent files is a change to the rules, as on GitHub.
    const files = findProtectedChanges(base, mergeBase, head);
    const contractChanges = findContractChanges(contractsOf(base[ARCH_FILE_PATH]), contracts.base, contracts.mergeBase, contracts.head);
    const block = expectedBlock(base, head, files);
    let changes = [...files, ...contractChanges];
    if (block !== null) {
      const compare = blocksToCompare(headAgents, block);
      const before: ProtectedContents = {};
      for (const p of compare) before[p] = baseTree && !baseTree.has(p) ? null : earlier && Object.hasOwn(earlier, p) ? earlier[p] : await getFile(c, p, mergeBaseSha);
      changes = [...changes, ...changedBlocks(compare, before, headAgents, block)];
    }
    ruleChanges = describeRuleChanges({ ...contracts.mergeBase, ...base }, { ...contracts.head, ...head }, changes);

    // Approved by a repository admin who is not the author, for this very commit, and a person.
    let approvedBy: string | null = null;
    if (changes.length) {
      for (const a of await bitbucketApprovals(env.DB, repo.id, pr.id, headSha)) {
        if (a.user_uuid === pr.author.uuid) continue;
        if (await isRepoAdmin(c, a.user_uuid)) {
          approvedBy = a.username;
          break;
        }
      }
    }
    const mergeBaseConfig = baseTree && earlier && [...baseTree.keys()].every((p) => !isConfigPath(p) || Object.hasOwn(earlier, p)) ? earlier : null;
    const blockChanges = changes.filter((p) => !files.includes(p));
    const input = { headFiles, treePaths: [...tree.keys()], base, mergeBase, head, approvedBy, mergeBaseConfig, blockChanges };
    outcome = checkPullRequest(input);
    const mergeBaseFiles = earlier && Object.fromEntries(Object.entries(earlier).filter(([p]) => want(p)));
    if (outcome.needsBase && baseTree && mergeBaseFiles) outcome = checkPullRequest({ ...input, mergeBaseFiles, mergeBasePaths: [...baseTree.keys()] });
    if (outcome.pendingWarnings) outcome = settleWarnings(outcome, mergeBaseFiles, baseTree && [...baseTree.keys()]);
  } catch (err) {
    console.error("voxium bitbucket check failed", repo.full_name, ev.prId, (err as Error).message);
    return stop("Voxium could not complete the check. It runs again on the next push.").catch(() => null);
  }

  // A newer push has its own check, which knows more, and so does a newer run of this commit, after an approval.
  const now = await getPullRequest(c, ev.prId).catch(() => null);
  if (now && !headSha.startsWith(now.source.commit.hash)) return null;
  if (!(await publish(outcome.state === "success" ? "success" : "failed", outcome.description))) return null;

  const { cycles: _c, needsBase: _n, pendingWarnings: _p, suggestions: _s, ...stored } = outcome;
  try {
    await saveBitbucketCheck(env.DB, { bb_repo_id: repo.id, pr_id: pr.id, head_sha: headSha, target_branch: target, state: outcome.state, description: outcome.description, summary_json: JSON.stringify(stored), agent: await pullAgent(c, pr, commits) });
  } catch (err) {
    console.error("voxium could not store the bitbucket check", repo.full_name, (err as Error).message);
  }
  // One summary comment, written once a check does not pass, or cannot be shown otherwise, and kept up to date after that.
  try {
    const row = await getBitbucketComment(env.DB, repo.id, pr.id, "summary");
    if (row || refused || outcome.state !== "success") {
      const body = renderSummary({ fullName: repo.full_name, headSha, outcome, ruleChanges, pageUrl, bitbucket: { web: `${WEB}/${from.fullName}` } });
      await post("summary", refused ? `${body}\n\n${NO_STATUS}` : body);
    }
  } catch (err) {
    console.error("voxium could not comment on the bitbucket pull request", repo.full_name, ev.prId, (err as Error).message);
  }
  const inEvent = { host: "bitbucket" as const, id: repo.id, name: repo.full_name };
  await emitEvent(env, repo.org_id, "check.finished", `bb:${repo.id}:${pr.id}:${headSha}:${name}:${run}`, checkData(inEvent, { number: pr.id, commit: headSha, outcome }, target, pageUrl));
  // The advisory review, after the verdict, never changing it. It has no build status of its own: Bitbucket counts every
  // passed build towards "at least N passed builds", so one would stand in for a build the branch restriction asks for.
  if (repo.advisory_enabled === 1 && target === repo.default_branch) {
    const host = {
      orgId: repo.org_id,
      name: repo.full_name,
      claim: () => claimBitbucketReview(env.DB, repo.id, headSha, MAX_REVIEWS_PER_DAY),
      diff: () => getPrDiff(c, pr.id),
      comment: (body: string) => post("advisory", body),
    };
    await runHostAdvisory(env, host, headSha, baseArch, call).catch((err) => console.error("voxium bitbucket advisory failed", repo.full_name, (err as Error).message));
  }
  return stored;
}
