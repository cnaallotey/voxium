import type { Architecture } from "@voxium/core";
import { ADVISORY_CONTEXT, advisoryRules, anthropicModel, claimReview, renderAdvisory, review, type CallModel, type Review } from "./advisory";
import type { Env } from "./env";
import { createIssueComment, setCommitStatus, updateIssueComment, type GhPullFile } from "./github";
import { claimComment, listComments, setComment, type RepoRow } from "./store";
import { reviewAllowance, reviewsHeadsUp } from "./billing";

const ADVISORY_COMMENT = "advisory";

export interface AdvisoryEvent {
  repoId: number;
  fullName: string;
  number: number;
  headSha: string;
  baseRef: string;
  defaultBranch: string;
}

/**
 * The advisory review of a pull request, after its check: only into the default branch, for a repository that turned it
 * on, with the advisory rules of the base branch, once a commit and within the daily cap. It writes the voxium/advisory
 * status and one comment, and never the voxium/rules status. What the model says goes to the pull request only.
 */
export async function runAdvisory(
  env: Env,
  token: string,
  ev: AdvisoryEvent,
  repo: RepoRow,
  base: Architecture | null,
  pullFiles: () => Promise<GhPullFile[]>,
  call: CallModel | null = env.ANTHROPIC_API_KEY ? anthropicModel(env.ANTHROPIC_API_KEY) : null,
): Promise<Review | null> {
  if (!call || repo.advisory_enabled !== 1 || ev.baseRef !== ev.defaultBranch || !base) return null;
  const rules = advisoryRules(base);
  if (!rules.length) return null;
  // Past the organization's AI reviews for the month: the comment says so, and no review runs.
  const allowance = await reviewAllowance(env, repo.org_id);
  if (!allowance.ok) {
    const paused: Review = { ok: false, reason: allowance.reason! };
    await postComment(env, token, ev, renderAdvisory(paused, ev.headSha, rules));
    await setCommitStatus(token, ev.fullName, ev.headSha, ADVISORY_CONTEXT, "success", "Not reviewed: this month's AI reviews are used up.").catch(() => {});
    await reviewsHeadsUp(env, repo.org_id, allowance.plan, allowance.used, allowance.limit).catch(() => false);
    return paused;
  }
  if (!(await claimReview(env.DB, repo.id, ev.headSha))) return null;
  // Owners hear at 80% of the month's reviews and when they are used up, counting this one.
  await reviewsHeadsUp(env, repo.org_id, allowance.plan, allowance.used + 1, allowance.limit).catch(() => false);
  // No "pending" first: a review the Worker cuts short would leave it pending for good. Nothing is shown until it is done.
  const status = (text: string) => setCommitStatus(token, ev.fullName, ev.headSha, ADVISORY_CONTEXT, "success", text).catch(() => {});
  let result: Review;
  try {
    result = await review(rules, await pullFiles(), call);
  } catch (err) {
    console.error("voxium advisory review failed", ev.fullName, ev.number, (err as Error).message);
    result = { ok: false, reason: "The review could not be completed. It runs again on the next push." };
  }
  await postComment(env, token, ev, renderAdvisory(result, ev.headSha, rules));
  // Always "success": an advisory review informs, it never blocks, even where someone made voxium/advisory a required
  // check. GitHub treats "error" as a failure there, so a review that could not run says so in its text, as on GitLab.
  if (!result.ok) await status(`Not reviewed: ${result.reason}`);
  else await status(result.findings.length ? `${result.findings.length} advisory concern(s), not blocking. See the comment.` : "No advisory concerns.");
  return result;
}

/** One advisory comment a pull request, edited in place on each review. */
async function postComment(env: Env, token: string, ev: AdvisoryEvent, body: string): Promise<void> {
  const key = { githubRepoId: ev.repoId, number: ev.number };
  try {
    const row = (await listComments(env.DB, key)).find((c) => c.kind === ADVISORY_COMMENT);
    if (row?.comment_id && row.state !== "deleted" && (await updateIssueComment(token, ev.fullName, row.comment_id, body))) return;
    const id = await createIssueComment(token, ev.fullName, ev.number, body);
    if (!(await claimComment(env.DB, key, ADVISORY_COMMENT, id))) await setComment(env.DB, key, ADVISORY_COMMENT, id, "open");
  } catch (err) {
    console.error("voxium could not post the advisory review", ev.fullName, ev.number, (err as Error).message);
  }
}
