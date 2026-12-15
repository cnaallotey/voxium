import { ARCH_FILE_PATH } from "@voxium/core";
import { snapshotOf, wantFor } from "./analysis";
import { getBranchSha, HOOK_EVENTS, listTree, updateHookEvents, type BbClient } from "./bitbucket";
import { bitbucketClient, readCommit, readProtectedAt, refreshNames } from "./bitbucket-job";
import { claimBitbucketSnapshot, saveBitbucketSnapshot, setBitbucketHook, type BitbucketRepoRow } from "./bitbucket-store";
import type { Env } from "./env";
import { newestHostSnapshots } from "./host-snapshots";
import { noticeNewViolations } from "./snapshot-notice";

/**
 * Have the webhook of a repository connected before Voxium analysed its main branch report pushes too. Once a
 * repository; a token that may not change the webhook leaves it as it is, and it is tried again at the next check.
 */
export async function ensurePushHook(env: Env, repo: BitbucketRepoRow, client?: BbClient): Promise<boolean> {
  if (repo.push_hook === 1) return true;
  if (!repo.hook_uuid) return false;
  try {
    await updateHookEvents(client ?? (await bitbucketClient(env, repo)), repo.hook_uuid, `${env.APP_URL}/api/bitbucket/hook/${repo.id}`);
    await setBitbucketHook(env.DB, repo.id, repo.hook_uuid);
    return true;
  } catch (err) {
    console.error(`voxium could not add ${HOOK_EVENTS[0]} to the bitbucket webhook`, repo.full_name, (err as Error).message);
    return false;
  }
}

export type BitbucketSnapshotOutcome = "saved" | "busy" | "not_set_up";

/** Analyse the tip of the main branch, at most once a minute, as runSnapshot does for GitHub. Keeps counts and names, never code. */
export async function runBitbucketSnapshot(env: Env, connected: BitbucketRepoRow, fresh?: BbClient): Promise<BitbucketSnapshotOutcome> {
  if (!(await claimBitbucketSnapshot(env.DB, connected.id))) return "busy";
  const started = new Date();
  const { repo, c } = fresh ? { repo: connected, c: fresh } : await refreshNames(env, await bitbucketClient(env, connected), connected);
  const sha = await getBranchSha(c, repo.default_branch);
  const base = { commit_sha: sha, created_at: started.toISOString().replace("T", " ").slice(0, 19) };
  const tree = await listTree(c, sha);
  if (!tree) {
    // Bitbucket could not list every file, so nothing can be said but that.
    await saveBitbucketSnapshot(env.DB, repo.id, { ...base, complete: 0, new_count: 0, baseline_count: 0, excepted_count: 0, warn_count: 0, snapshot_json: "null" });
    return "saved";
  }
  const protectedFiles = await readProtectedAt(c, sha);
  if (!protectedFiles[ARCH_FILE_PATH]) return "not_set_up";
  const taken = snapshotOf(await readCommit(c, sha, tree, wantFor(protectedFiles[ARCH_FILE_PATH])), [...tree.keys()], protectedFiles, started);
  if (!taken) return "not_set_up";
  const before = (await newestHostSnapshots(env.DB, "bitbucket", repo.id)).complete;
  await saveBitbucketSnapshot(env.DB, repo.id, {
    ...base,
    complete: taken.complete ? 1 : 0,
    new_count: taken.counts.new,
    baseline_count: taken.counts.baseline,
    excepted_count: taken.counts.excepted,
    warn_count: taken.counts.warn,
    snapshot_json: JSON.stringify(taken.snapshot),
  });
  if (taken.complete) {
    const at = { host: "bitbucket" as const, id: repo.id, name: repo.full_name, branch: repo.default_branch, sha, page: `/bitbucket/${repo.id}/drift` };
    await noticeNewViolations(env, repo.org_id, at, { count: taken.counts.new, before: before?.new_count ?? 0, rules: taken.snapshot?.rules ?? [] });
  }
  return "saved";
}

/** A push: the main branch is read from Bitbucket again first, as it may have changed there, and a push to it is analysed. */
export async function runBitbucketPush(env: Env, connected: BitbucketRepoRow, branches: string[]): Promise<BitbucketSnapshotOutcome | "other_branch"> {
  const { repo, c } = await refreshNames(env, await bitbucketClient(env, connected), connected);
  return branches.includes(repo.default_branch) ? runBitbucketSnapshot(env, repo, c) : "other_branch";
}
