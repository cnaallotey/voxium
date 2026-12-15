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
import { advisoryRules, ADVISORY_CONTEXT, anthropicModel, MAX_REVIEWS_PER_DAY, renderAdvisory, review, type CallModel, type Review } from "./advisory";
import { checkPullRequest, parseArch, settleWarnings, snapshotOf, wantFor, type PrCheckOutcome, type StoredOutcome } from "./analysis";
import { renderSummary } from "./comments";
import type { Env } from "./env";
import {
  accessLevel,
  createNote,
  fetchArchive,
  getBranchSha,
  getFile,
  getMergeBase,
  getMergeRequest,
  getProject,
  isHumanUser,
  listMrDiffs,
  listTree,
  setStatus,
  updateNote,
  type GlClient,
} from "./gitlab";
import {
  claimGitlabReview,
  claimGitlabSnapshot,
  getGitlabNote,
  gitlabApprovals,
  saveGitlabCheck,
  saveGitlabSnapshot,
  setGitlabDefaultBranch,
  setGitlabNote,
  setGitlabToken,
  latestGitlabSnapshot,
  type GitlabProjectRow,
} from "./gitlab-store";
import { openSealed, sealText } from "./notify";
import { beginCheck, isLatestCheck } from "./store";
import { readTarGz } from "./tar";
import { noteContributor, reviewAllowance, reviewsHeadsUp } from "./billing";
import { emitEvent } from "./webhook-events";
import { checkData, newViolationsData } from "./webhook-payloads";

/** GitLab's Maintainer access level: who may approve a change to the rules, as an Owner or Team Leader does on GitHub. */
export const MAINTAINER = 40;

export async function gitlabClient(env: Env, project: GitlabProjectRow): Promise<GlClient> {
  const opened = await openSealed(env.SESSION_SECRET, project.token_enc, "gitlab");
  if (!opened) throw new Error("The project's token cannot be read.");
  // A token sealed with the key Slack webhooks shared before is sealed again with GitLab's own.
  if (opened.legacy) {
    await setGitlabToken(env.DB, project.id, project.token_enc, await sealText(env.SESSION_SECRET, opened.text, "gitlab")).catch((err) =>
      console.error("voxium could not reseal a gitlab token", project.path, (err as Error).message),
    );
  }
  return { base: project.host, token: opened.text };
}

/**
 * The project with its default branch as GitLab has it now, which is kept: it can be changed on GitLab at any time
 * after the project was connected. When GitLab cannot say, the one on record.
 */
export async function refreshDefaultBranch(env: Env, c: GlClient, project: GitlabProjectRow): Promise<GitlabProjectRow> {
  try {
    const now = await getProject(c, project.project_id);
    if (now.id !== project.project_id || !now.default_branch || now.default_branch === project.default_branch) return project;
    await setGitlabDefaultBranch(env.DB, project.id, now.default_branch);
    return { ...project, default_branch: now.default_branch };
  } catch (err) {
    console.error("voxium could not read the gitlab project", project.path, (err as Error).message);
    return project;
  }
}

/**
 * The checks of one commit are numbered, as a GitHub repository's are, so that a run that finishes late never replaces
 * the verdict of a newer one. A GitLab project is numbered under the negative of its Voxium id, which no GitHub
 * repository's id can be.
 */
const runKey = (project: GitlabProjectRow) => -project.id;

const statusName = (target: string, defaultBranch: string) => (target === defaultBranch ? "voxium/rules" : `voxium/rules (${target})`);

async function readProtectedAt(c: GlClient, project: number, sha: string): Promise<ProtectedContents> {
  return Object.fromEntries(await Promise.all(PROTECTED_FILES.map(async (p) => [p, await getFile(c, project, p, sha)] as const)));
}

/** The files of a commit that the filter wants, verified against the tree's blob hashes, so .gitattributes cannot change them. */
async function readCommit(c: GlClient, project: number, sha: string, tree: Map<string, string>, want: (p: string) => boolean): Promise<FileMap> {
  return readTarGz(await fetchArchive(c, project, sha), { want, expect: tree });
}

/**
 * The contracts the base rules list, at the merge base, the head and the base. The head's come from its archive, which
 * holds a symlink as a link and leaves out a file over its size limit: such a contract reads as unreadable, differently at
 * each commit, so any pull request counts as changing it. GitLab's file API would give a link's target path instead of
 * what it points to, and a change to that file would go unseen.
 */
async function readContracts(
  c: GlClient,
  project: number,
  paths: string[],
  shas: { base: string; mergeBase: string },
  tree: Map<string, string>,
  baseTree: Map<string, string> | null,
  headFiles: FileMap,
): Promise<{ base: ProtectedContents; mergeBase: ProtectedContents; head: ProtectedContents }> {
  const head: ProtectedContents = {};
  const mergeBase: ProtectedContents = {};
  const base: ProtectedContents = {};
  for (const p of paths) head[p] = !tree.has(p) ? null : Object.hasOwn(headFiles, p) ? headFiles[p] : `${CONTRACT_UNREADABLE}head`;
  const want = new Set(paths);
  const earlier = baseTree ? await readEarlier(c, project, shas.mergeBase, baseTree, tree, headFiles, (p) => want.has(p)) : null;
  for (const p of paths) {
    if (!earlier) mergeBase[p] = await getFile(c, project, p, shas.mergeBase);
    else mergeBase[p] = !baseTree!.has(p) ? null : Object.hasOwn(earlier, p) ? earlier[p] : `${CONTRACT_UNREADABLE}merge-base`;
    // The base only matters to see a change that is there already, so reading it can only ever take a label away.
    base[p] = head[p] === mergeBase[p] || shas.base === shas.mergeBase ? mergeBase[p] : await getFile(c, project, p, shas.base);
  }
  return { base, mergeBase, head };
}

/** The files of an earlier commit a filter wants: those whose blob is the same as at the later commit are taken from it. */
async function readEarlier(c: GlClient, project: number, sha: string, tree: Map<string, string>, laterTree: Map<string, string>, later: FileMap, want: (p: string) => boolean): Promise<FileMap> {
  const out: FileMap = {};
  const missing: string[] = [];
  for (const [p, blob] of tree) {
    if (!want(p)) continue;
    if (laterTree.get(p) === blob && Object.hasOwn(later, p)) out[p] = later[p];
    else missing.push(p);
  }
  // A few files one by one; more, as an archive.
  if (missing.length > 40) return readCommit(c, project, sha, tree, want);
  for (const p of missing) {
    const text = await getFile(c, project, p, sha);
    if (text !== null) out[p] = text;
  }
  return out;
}

export interface GitlabMrEvent {
  iid: number;
}

/**
 * Check a merge request and report it as a commit status, judged by the rules of its target branch: as a GitHub pull
 * request is, with approvals of a change to the rules taken from GitLab for the exact commit. Code is read in memory and
 * dropped; only the result is kept. Anything that cannot be read is a failure that says so, never a pass.
 */
export async function runGitlabMrCheck(env: Env, connected: GitlabProjectRow, ev: GitlabMrEvent, call?: CallModel | null): Promise<StoredOutcome | null> {
  const c = await gitlabClient(env, connected);
  const project = await refreshDefaultBranch(env, c, connected);
  const pid = project.project_id;
  const mr = await getMergeRequest(c, pid, ev.iid);
  if (mr.state !== "opened") return null;
  // The author counts as one of the organization's developers. GitLab's project and group access tokens are bot users.
  const bot = /^(project|group)_\d+_bot|\[bot\]$/i.test(mr.author.username);
  await noteContributor(env.DB, connected.org_id, `gitlab:${connected.host}:${mr.author.id}`, bot).catch(() => {});
  const headSha = mr.sha;
  const name = statusName(mr.target_branch, project.default_branch);
  const pageUrl = `${env.APP_URL}/gitlab/${project.id}`;
  type State = "pending" | "running" | "success" | "failed";
  const status = (state: State, text: string) => setStatus(c, pid, headSha, name, state, text, pageUrl);
  let run: number;
  try {
    run = await beginCheck(env.DB, runKey(project), headSha, name);
  } catch (err) {
    console.error("voxium gitlab check could not start", project.path, ev.iid, (err as Error).message);
    // An approval may just have been withdrawn, so an earlier pass must not stay.
    await status("failed", "Voxium could not complete the check. It runs again on the next push.").catch(() => {});
    return null;
  }
  /** Publish, unless a newer run of this commit has started: it knows more and publishes its own. */
  const publish = async (state: State, text: string): Promise<boolean> => {
    if (!(await isLatestCheck(env.DB, runKey(project), headSha, name, run))) return false;
    await status(state, text);
    return true;
  };

  let outcome: PrCheckOutcome;
  let ruleChanges: string[] = [];
  let baseArch: ReturnType<typeof parseArch> = null;
  try {
    const baseSha = await getBranchSha(c, pid, mr.target_branch);
    const base = await readProtectedAt(c, pid, baseSha);
    if (!base[ARCH_FILE_PATH]) {
      // GitLab does not wait for a status that never comes, so into the default branch, silence would read as no
      // objection. It is said plainly instead, and never as a pass. Other branches without rules have no check.
      if (mr.target_branch === project.default_branch) {
        await publish("failed", `Voxium is not set up on ${mr.target_branch}: there is no voxium/architecture.json, so nothing was checked.`);
      }
      return null;
    }
    baseArch = parseArch(base[ARCH_FILE_PATH]);
    if (!(await publish("running", "Voxium is checking the architecture."))) return null;
    const mergeBaseSha = await getMergeBase(c, pid, baseSha, headSha);
    const [mergeBase, head] = await Promise.all([readProtectedAt(c, pid, mergeBaseSha), readProtectedAt(c, pid, headSha)]);
    const tree = await listTree(c, pid, headSha);
    if (!tree) {
      // Without every path and its blob, what the archive holds cannot be trusted, so nothing is judged.
      await publish("failed", "The project is too large for GitLab to list all of its files, so Voxium cannot check it.");
      return null;
    }
    const baseTree = await listTree(c, pid, mergeBaseSha);
    const contractPaths = contractsOf(base[ARCH_FILE_PATH]).map((d) => d.path);
    const want = wantFor(baseArch, head[ARCH_FILE_PATH]);
    const headFiles = await readCommit(c, pid, headSha, tree, (p) => want(p) || contractPaths.includes(p));
    const contracts = await readContracts(c, pid, contractPaths, { base: baseSha, mergeBase: mergeBaseSha }, tree, baseTree, headFiles);
    for (const p of contractPaths) if (!want(p)) delete headFiles[p];

    // A change to the Voxium block of the agent files is a change to the rules, as on GitHub.
    const files = findProtectedChanges(base, mergeBase, head);
    const contractChanges = findContractChanges(contractsOf(base[ARCH_FILE_PATH]), contracts.base, contracts.mergeBase, contracts.head);
    const block = expectedBlock(base, head, files);
    let changes = [...files, ...contractChanges];
    if (block !== null) {
      const headAgents: ProtectedContents = Object.fromEntries(AGENT_FILES.map((p) => [p, tree.has(p) ? (headFiles[p] ?? null) : null]));
      const compare = blocksToCompare(headAgents, block).filter((p) => !(tree.has(p) && baseTree?.has(p) && tree.get(p) === baseTree.get(p) && Object.hasOwn(headFiles, p)));
      const earlier: ProtectedContents = {};
      for (const p of compare) earlier[p] = baseTree && !baseTree.has(p) ? null : await getFile(c, pid, p, mergeBaseSha);
      changes = [...changes, ...changedBlocks(compare, earlier, headAgents, block)];
    }
    ruleChanges = describeRuleChanges({ ...contracts.mergeBase, ...base }, { ...contracts.head, ...head }, changes);

    // Approved by a Maintainer who is not the author, for this very commit, and a person: an access token is a bot user
    // that can hold the Maintainer role, and an agent never approves a change to the rules.
    let approvedBy: string | null = null;
    if (changes.length) {
      for (const a of await gitlabApprovals(env.DB, project.id, mr.iid, headSha)) {
        if (a.user_id === mr.author.id) continue;
        if (!(await isHumanUser(c, a.user_id))) continue;
        if ((await accessLevel(c, pid, a.user_id)) >= MAINTAINER) {
          approvedBy = a.username;
          break;
        }
      }
    }
    const mergeBaseConfig =
      baseTree
        ? await (async () => {
            const got = await readEarlier(c, pid, mergeBaseSha, baseTree, tree, headFiles, isConfigPath);
            return [...baseTree.keys()].every((p) => !isConfigPath(p) || Object.hasOwn(got, p)) ? got : null;
          })()
        : null;
    const blockChanges = changes.filter((p) => !files.includes(p));
    const input = { headFiles, treePaths: [...tree.keys()], base, mergeBase, head, approvedBy, mergeBaseConfig, blockChanges };
    outcome = checkPullRequest(input);
    let earlierFiles: FileMap | null = null;
    const readBase = async () => (earlierFiles ??= baseTree ? await readEarlier(c, pid, mergeBaseSha, baseTree, tree, headFiles, want) : null);
    if (outcome.needsBase && baseTree) outcome = checkPullRequest({ ...input, mergeBaseFiles: (await readBase())!, mergeBasePaths: [...baseTree.keys()] });
    if (outcome.pendingWarnings) outcome = settleWarnings(outcome, await readBase().catch(() => null), baseTree && [...baseTree.keys()]);
  } catch (err) {
    console.error("voxium gitlab check failed", project.path, ev.iid, (err as Error).message);
    await publish("failed", "Voxium could not complete the check. It runs again on the next push.").catch(() => {});
    return null;
  }

  // A newer push has its own check, which knows more, and so does a newer run of this commit, after an approval was
  // given or taken back.
  const now = await getMergeRequest(c, pid, ev.iid).catch(() => null);
  if (now && now.sha !== headSha) return null;
  if (!(await publish(outcome.state === "success" ? "success" : "failed", outcome.description))) return null;

  const { cycles: _c, needsBase: _n, pendingWarnings: _p, suggestions: _s, ...stored } = outcome;
  try {
    await saveGitlabCheck(env.DB, { gl_project_id: project.id, mr_iid: mr.iid, head_sha: headSha, target_branch: mr.target_branch, state: outcome.state, description: outcome.description, summary_json: JSON.stringify(stored) });
  } catch (err) {
    console.error("voxium could not store the gitlab check", project.path, (err as Error).message);
  }
  // One summary note, written once a check does not pass and kept up to date after that.
  try {
    const note = await getGitlabNote(env.DB, project.id, mr.iid, "summary");
    if (note || outcome.state !== "success") {
      const body = renderSummary({ fullName: project.path, headSha, outcome, ruleChanges, pageUrl, gitlab: { web: `${project.host}/${project.path}` } });
      if (!note || !(await updateNote(c, pid, mr.iid, note.note_id, body))) await setGitlabNote(env.DB, project.id, mr.iid, "summary", await createNote(c, pid, mr.iid, body));
    }
  } catch (err) {
    console.error("voxium could not comment on the merge request", project.path, ev.iid, (err as Error).message);
  }
  const inEvent = { host: "gitlab" as const, id: project.id, name: project.path };
  await emitEvent(env, project.org_id, "check.finished", `gl:${project.id}:${mr.iid}:${headSha}:${name}:${run}`, checkData(inEvent, { number: mr.iid, commit: headSha, outcome }, mr.target_branch, pageUrl));
  // The advisory review, after the verdict, never changing it.
  if (mr.target_branch === project.default_branch) {
    await runGitlabAdvisory(env, c, project, mr.iid, headSha, baseArch, call).catch((err) => console.error("voxium gitlab advisory failed", project.path, (err as Error).message));
  }
  return stored;
}

async function runGitlabAdvisory(env: Env, c: GlClient, project: GitlabProjectRow, iid: number, sha: string, base: ReturnType<typeof parseArch>, given?: CallModel | null): Promise<Review | null> {
  const call = given !== undefined ? given : env.ANTHROPIC_API_KEY ? anthropicModel(env.ANTHROPIC_API_KEY) : null;
  if (!call || project.advisory_enabled !== 1 || !base) return null;
  const rules = advisoryRules(base);
  if (!rules.length) return null;
  const pid = project.project_id;
  // Past the organization's AI reviews for the month: the note says so, and no review runs.
  const allowance = await reviewAllowance(env, project.org_id);
  if (!allowance.ok) {
    const paused: Review = { ok: false, reason: allowance.reason! };
    const body = renderAdvisory(paused, sha, rules);
    const note = await getGitlabNote(env.DB, project.id, iid, "advisory");
    if (!note || !(await updateNote(c, pid, iid, note.note_id, body))) await setGitlabNote(env.DB, project.id, iid, "advisory", await createNote(c, pid, iid, body));
    await setStatus(c, pid, sha, ADVISORY_CONTEXT, "success", `Not reviewed: the AI reviews of ${new Date().toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" })} are used up.`).catch(() => {});
    await reviewsHeadsUp(env, project.org_id, allowance.plan, allowance.used, allowance.limit).catch(() => false);
    return paused;
  }
  if (!(await claimGitlabReview(env.DB, project.id, sha, MAX_REVIEWS_PER_DAY))) return null;
  // Owners hear at 80% of the month's reviews and when they are used up, counting this one.
  await reviewsHeadsUp(env, project.org_id, allowance.plan, allowance.used + 1, allowance.limit).catch(() => false);
  await setStatus(c, pid, sha, ADVISORY_CONTEXT, "running", "Voxium is reviewing the diff against the advisory rules.").catch(() => {});
  let result: Review;
  try {
    result = await review(rules, await listMrDiffs(c, pid, iid), call);
  } catch (err) {
    console.error("voxium gitlab advisory review failed", project.path, (err as Error).message);
    result = { ok: false, reason: "The review could not be completed. It runs again on the next push." };
  }
  const body = renderAdvisory(result, sha, rules);
  const note = await getGitlabNote(env.DB, project.id, iid, "advisory");
  if (!note || !(await updateNote(c, pid, iid, note.note_id, body))) await setGitlabNote(env.DB, project.id, iid, "advisory", await createNote(c, pid, iid, body));
  // GitLab has no "error" either; an advisory status is never a failure, so a review that could not run says so in its text.
  await setStatus(
    c,
    pid,
    sha,
    ADVISORY_CONTEXT,
    "success",
    !result.ok ? `Not reviewed: ${result.reason}` : result.findings.length ? `${result.findings.length} advisory concern(s), not blocking. See the comment.` : "No advisory concerns.",
  ).catch(() => {});
  return result;
}

/** Analyse the tip of the default branch after a push to it, at most once a minute. Keeps counts and names, never code. */
export async function runGitlabSnapshot(env: Env, connected: GitlabProjectRow, opts: { fresh?: boolean } = {}): Promise<"saved" | "busy" | "not_set_up"> {
  if (!(await claimGitlabSnapshot(env.DB, connected.id))) return "busy";
  const c = await gitlabClient(env, connected);
  const project = opts.fresh ? connected : await refreshDefaultBranch(env, c, connected);
  const pid = project.project_id;
  const sha = await getBranchSha(c, pid, project.default_branch);
  const tree = await listTree(c, pid, sha);
  const zero = { commit_sha: sha, complete: 0, new_count: 0, baseline_count: 0, excepted_count: 0, warn_count: 0, snapshot_json: "null" };
  if (!tree) {
    await saveGitlabSnapshot(env.DB, project.id, zero);
    return "saved";
  }
  const protectedFiles = await readProtectedAt(c, pid, sha);
  const files = await readCommit(c, pid, sha, tree, wantFor(protectedFiles[ARCH_FILE_PATH]));
  const taken = snapshotOf(files, [...tree.keys()], protectedFiles);
  if (!taken) return "not_set_up";
  const previous = (await latestGitlabSnapshot(env.DB, project.id, true))?.new_count ?? 0;
  await saveGitlabSnapshot(env.DB, project.id, {
    commit_sha: sha,
    complete: taken.complete ? 1 : 0,
    new_count: taken.counts.new,
    baseline_count: taken.counts.baseline,
    excepted_count: taken.counts.excepted,
    warn_count: taken.counts.warn,
    snapshot_json: JSON.stringify(taken.snapshot),
  });
  // As on GitHub: said when there are more than the last time all the code was read.
  if (taken.complete && taken.counts.new > previous) {
    const violations = { branch: project.default_branch, commit: sha, count: taken.counts.new, before: previous, rules: taken.snapshot?.rules ?? [] };
    await emitEvent(env, project.org_id, "violations.new", `gl:${project.id}:${sha}`, newViolationsData({ host: "gitlab", id: project.id, name: project.path }, violations, `${env.APP_URL}/gitlab/${project.id}`));
  }
  return "saved";
}

/**
 * A push: the default branch is read from GitLab again first, as it may have changed there, and a push to it is
 * analysed.
 */
export async function runGitlabPush(env: Env, project: GitlabProjectRow, ref: string): Promise<"saved" | "busy" | "not_set_up" | "other_branch"> {
  const fresh = await refreshDefaultBranch(env, await gitlabClient(env, project), project);
  if (ref !== `refs/heads/${fresh.default_branch}`) return "other_branch";
  return runGitlabSnapshot(env, fresh, { fresh: true });
}
