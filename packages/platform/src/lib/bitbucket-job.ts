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
import { checkPullRequest, parseArch, settleWarnings, wantFor, type PrCheckOutcome, type StoredOutcome } from "./analysis";
import { noteContributor } from "./billing";
import {
  asCommitted,
  createComment,
  fetchArchive,
  getBranchSha,
  getCommitSha,
  getFile,
  getMergeBase,
  getPullRequest,
  getRepository,
  isRepoAdmin,
  listTree,
  setStatus,
  statusKey,
  updateComment,
  WEB,
  type BbClient,
  type StatusState,
} from "./bitbucket";
import {
  bitbucketApprovals,
  getBitbucketComment,
  saveBitbucketCheck,
  setBitbucketComment,
  setBitbucketNames,
  type BitbucketRepoRow,
} from "./bitbucket-store";
import { renderSummary } from "./comments";
import type { Env } from "./env";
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

async function readProtectedAt(c: BbClient, sha: string): Promise<ProtectedContents> {
  return Object.fromEntries(await Promise.all(PROTECTED_FILES.map(async (p) => [p, await getFile(c, p, sha)] as const)));
}

/** The files of a commit the filter wants, each only when its archive copy is as committed. */
async function readCommit(c: BbClient, sha: string, tree: Map<string, number>, want: (p: string) => boolean): Promise<FileMap> {
  return asCommitted(await readTarGz(await fetchArchive(c, sha), { want: (p) => tree.has(p) && want(p) }), tree);
}

/** A path's text from a commit read with a filter: null when the commit has no such file, a marker when it could not be read. */
const fromRead = (tree: Map<string, number> | null, files: FileMap | null, p: string, label: string): string | null =>
  tree && !tree.has(p) ? null : files && Object.hasOwn(files, p) ? files[p] : `${CONTRACT_UNREADABLE}${label}`;

export interface BitbucketPrEvent {
  prId: number;
}

/**
 * Check a pull request and report it as a commit build status, judged by the rules of its target branch, as a GitHub
 * pull request is, with approvals of a change to the rules taken from Bitbucket for the exact commit. Code is read in
 * memory and dropped; only the result is kept. Anything that cannot be read is a failure that says so, never a pass.
 */
export async function runBitbucketPrCheck(env: Env, connected: BitbucketRepoRow, ev: BitbucketPrEvent): Promise<StoredOutcome | null> {
  const { repo, c } = await refreshNames(env, await bitbucketClient(env, connected), connected);
  const pr = await getPullRequest(c, ev.prId);
  if (pr.state !== "OPEN") return null;
  const pageUrl = `${env.APP_URL}/bitbucket/${repo.id}`;
  const web = `${WEB}/${repo.full_name}`;
  const comment = async (body: string) => {
    const row = await getBitbucketComment(env.DB, repo.id, pr.id, "summary");
    if (!row || !(await updateComment(c, pr.id, row.comment_id, body))) await setBitbucketComment(env.DB, repo.id, pr.id, "summary", await createComment(c, pr.id, body));
  };
  // A fork's commits are not in this repository, so they have no status to carry and cannot be read: said, never passed.
  if (pr.source.repository?.uuid && pr.source.repository.uuid !== repo.repo_uuid) {
    await comment("### ⚠️ Voxium: not checked\n\nVoxium does not check pull requests from forks yet. Push the branch to this repository to have it checked.").catch((err) =>
      console.error("voxium could not comment on the bitbucket pull request", repo.full_name, (err as Error).message),
    );
    return null;
  }
  // The author counts as one of the organization's developers; access tokens act as app users.
  await noteContributor(env.DB, repo.org_id, `bitbucket:${pr.author.uuid}`, pr.author.type !== undefined && pr.author.type !== "user").catch(() => {});
  const headSha = await getCommitSha(c, pr.source.commit.hash);
  const target = pr.destination.branch.name;
  const name = statusName(target, repo.default_branch);
  const key = statusKey(target, repo.default_branch);
  const status = (state: StatusState, text: string) => setStatus(c, headSha, { key, name, state, description: text, url: pageUrl });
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

  let outcome: PrCheckOutcome;
  let ruleChanges: string[] = [];
  try {
    const baseSha = await getBranchSha(c, target);
    const base = await readProtectedAt(c, baseSha);
    if (!base[ARCH_FILE_PATH]) {
      // Into the main branch, silence would read as no objection, so it is said plainly, and never as a pass.
      if (target === repo.default_branch) await publish("failed", `Voxium is not set up on ${target}: there is no voxium/architecture.json, so nothing was checked.`);
      return null;
    }
    const baseArch = parseArch(base[ARCH_FILE_PATH]);
    if (!(await publish("running", "Voxium is checking the architecture."))) return null;
    const mergeBaseSha = await getMergeBase(c, baseSha, headSha);
    const [mergeBase, head] = await Promise.all([readProtectedAt(c, mergeBaseSha), readProtectedAt(c, headSha)]);
    const tree = await listTree(c, headSha);
    if (!tree) {
      // Without every path and its size, what the archive holds cannot be trusted, so nothing is judged.
      await publish("failed", "The repository is too large for Bitbucket to list all of its files, so Voxium cannot check it.");
      return null;
    }
    const baseTree = await listTree(c, mergeBaseSha);
    const contractPaths = contractsOf(base[ARCH_FILE_PATH]).map((d) => d.path);
    const want = wantFor(baseArch, head[ARCH_FILE_PATH]);
    const extra = (p: string) => contractPaths.includes(p) || (AGENT_FILES as readonly string[]).includes(p);
    const headFiles = await readCommit(c, headSha, tree, (p) => want(p) || extra(p));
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
    await publish("failed", "Voxium could not complete the check. It runs again on the next push.").catch(() => {});
    return null;
  }

  // A newer push has its own check, which knows more, and so does a newer run of this commit, after an approval.
  const now = await getPullRequest(c, ev.prId).catch(() => null);
  if (now && !headSha.startsWith(now.source.commit.hash)) return null;
  if (!(await publish(outcome.state === "success" ? "success" : "failed", outcome.description))) return null;

  const { cycles: _c, needsBase: _n, pendingWarnings: _p, suggestions: _s, ...stored } = outcome;
  try {
    await saveBitbucketCheck(env.DB, { bb_repo_id: repo.id, pr_id: pr.id, head_sha: headSha, target_branch: target, state: outcome.state, description: outcome.description, summary_json: JSON.stringify(stored) });
  } catch (err) {
    console.error("voxium could not store the bitbucket check", repo.full_name, (err as Error).message);
  }
  // One summary comment, written once a check does not pass and kept up to date after that.
  try {
    const row = await getBitbucketComment(env.DB, repo.id, pr.id, "summary");
    if (row || outcome.state !== "success") await comment(renderSummary({ fullName: repo.full_name, headSha, outcome, ruleChanges, pageUrl, bitbucket: { web } }));
  } catch (err) {
    console.error("voxium could not comment on the bitbucket pull request", repo.full_name, ev.prId, (err as Error).message);
  }
  const inEvent = { host: "bitbucket" as const, id: repo.id, name: repo.full_name };
  await emitEvent(env, repo.org_id, "check.finished", `bb:${repo.id}:${pr.id}:${headSha}:${name}:${run}`, checkData(inEvent, { number: pr.id, commit: headSha, outcome }, target, pageUrl));
  return stored;
}
