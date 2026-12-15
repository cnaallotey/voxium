import type { Architecture, DiffFile } from "@voxium/core";
import { advisoryRules, anthropicModel, renderAdvisory, review, type CallModel, type Review } from "./advisory";
import { reviewAllowance, reviewsHeadsUp } from "./billing";
import type { Env } from "./env";

/** What the advisory review needs of GitLab or Bitbucket. */
export interface AdvisoryHost {
  orgId: number;
  /** The project or repository, for the logs. */
  name: string;
  /** Claim the one review of this commit, within the daily cap. */
  claim(): Promise<boolean>;
  /** The changed files, or null when the diff is too large to read. */
  diff(): Promise<DiffFile[] | null>;
  /** Write the one advisory comment, or edit it. */
  comment(body: string): Promise<void>;
  /** The voxium/advisory status, where it can never change whether something may be merged. Never a failure. */
  status?(state: "running" | "success", text: string): Promise<void>;
}

/**
 * The advisory review of a merge or pull request on GitLab or Bitbucket, after its check, with the advisory rules of the
 * base branch and the plan's limits, as runAdvisory does for GitHub. What the model says goes to the comment only.
 */
export async function runHostAdvisory(env: Env, host: AdvisoryHost, sha: string, base: Architecture | null, given?: CallModel | null): Promise<Review | null> {
  const call = given !== undefined ? given : env.ANTHROPIC_API_KEY ? anthropicModel(env.ANTHROPIC_API_KEY) : null;
  if (!call || !base) return null;
  const rules = advisoryRules(base);
  if (!rules.length) return null;
  const status = async (state: "running" | "success", text: string) => host.status?.(state, text).catch(() => {});
  // Past the organization's AI reviews for the month: the comment says so, and no review runs.
  const allowance = await reviewAllowance(env, host.orgId);
  if (!allowance.ok) {
    const paused: Review = { ok: false, reason: allowance.reason! };
    await host.comment(renderAdvisory(paused, sha, rules));
    await status("success", `Not reviewed: the AI reviews of ${new Date().toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" })} are used up.`);
    await reviewsHeadsUp(env, host.orgId, allowance.plan, allowance.used, allowance.limit).catch(() => false);
    return paused;
  }
  if (!(await host.claim())) return null;
  // Owners hear at 80% of the month's reviews and when they are used up, counting this one.
  await reviewsHeadsUp(env, host.orgId, allowance.plan, allowance.used + 1, allowance.limit).catch(() => false);
  await status("running", "Voxium is reviewing the diff against the advisory rules.");
  let result: Review;
  try {
    const files = await host.diff();
    result = files ? await review(rules, files, call) : { ok: false, reason: "The diff is too large to review." };
  } catch (err) {
    console.error("voxium advisory review failed", host.name, (err as Error).message);
    result = { ok: false, reason: "The review could not be completed. It runs again on the next push." };
  }
  await host.comment(renderAdvisory(result, sha, rules));
  // An advisory status is never a failure, so a review that could not run says so in its text.
  await status("success", !result.ok ? `Not reviewed: ${result.reason}` : result.findings.length ? `${result.findings.length} advisory concern(s), not blocking. See the comment.` : "No advisory concerns.");
  return result;
}
