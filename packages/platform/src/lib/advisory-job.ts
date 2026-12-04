import type { Architecture } from "@voxium/core";
import { createHash } from "node:crypto";
import { ADVISORY_CONTEXT, ADVISORY_MODEL, advisoryRules, anthropicModel, claimReview, renderAdvisory, review, type CallModel, type Finding, type Review } from "./advisory";
import { commentableLines, marker } from "./comments";
import type { Env } from "./env";
import { createIssueComment, createReview, listReviewComments, setCommitStatus, updateIssueComment, type GhPullFile } from "./github";
import { plain } from "./markdown";
import { claimComment, listComments, releaseComment, setComment, type RepoRow } from "./store";
import { reviewAllowance, reviewsHeadsUp } from "./billing";

const ADVISORY_COMMENT = "advisory";
/** The most findings of one review that also get a comment on their line. */
export const MAX_LINE_COMMENTS = 10;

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
    await postKindComment(env, token, ev, ADVISORY_COMMENT, renderAdvisory(paused, ev.headSha, rules));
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
  await postKindComment(env, token, ev, ADVISORY_COMMENT, renderAdvisory(result, ev.headSha, rules));
  if (result.ok && result.findings.length) await postLineComments(env, token, ev, result.findings, pullFiles);
  // Always "success": an advisory review informs, it never blocks, even where someone made voxium/advisory a required
  // check. GitHub treats "error" as a failure there, so a review that could not run says so in its text, as on GitLab.
  if (!result.ok) await status(`Not reviewed: ${result.reason}`);
  else await status(result.findings.length ? `${result.findings.length} advisory concern(s), not blocking. See the comment.` : "No advisory concerns.");
  return result;
}

/** One comment of a kind a pull request (the advisory review, the fix suggestions), edited in place each time. */
export async function postKindComment(env: Env, token: string, ev: AdvisoryEvent, kind: string, body: string, opts: { editOnly?: boolean } = {}): Promise<void> {
  const key = { githubRepoId: ev.repoId, number: ev.number };
  try {
    const row = (await listComments(env.DB, key)).find((c) => c.kind === kind);
    if (row?.comment_id && row.state !== "deleted" && (await updateIssueComment(token, ev.fullName, row.comment_id, body))) return;
    if (opts.editOnly) return;
    const id = await createIssueComment(token, ev.fullName, ev.number, body);
    if (!(await claimComment(env.DB, key, kind, id))) await setComment(env.DB, key, kind, id, "open");
  } catch (err) {
    console.error("voxium could not post a comment", kind, ev.fullName, ev.number, (err as Error).message);
  }
}

/** The most line comments the advisory review makes on one pull request, over all its commits. */
export const MAX_LINE_COMMENTS_PER_PULL = 30;

/** The text of a line of the new file, from a patch. */
export function lineText(patch: string | undefined, line: number): string | null {
  let next = 0;
  for (const l of (patch ?? "").split("\n")) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (hunk) next = Number(hunk[1]);
    else if (next && (l.startsWith("+") || l.startsWith(" "))) {
      if (next === line) return l.slice(1).trim();
      next++;
    }
  }
  return null;
}

/**
 * A finding's comment kind: the same rule about the same code in the same file is said once a pull request, also when
 * a push above it moves it to another line.
 */
export const lineKind = (f: Finding, text: string) => `advisory-line:${createHash("sha256").update(`${f.rule}\u0000${f.file}\u0000${text}`).digest("hex").slice(0, 24)}`;

export function renderLineComment(f: Finding, kind: string): string {
  return [`**${plain(f.rule)}** (advisory, not blocking)`, "", plain(f.concern), "", `_From the Voxium advisory review by ${ADVISORY_MODEL}, which can be wrong._`, "", marker(kind)].join("\n");
}

/**
 * The findings that name a line GitHub can comment on, each as a comment on that line, in one review. A finding said on
 * an earlier commit is not said again. Only that a comment exists is kept, never what it says.
 */
export async function postLineComments(env: Env, token: string, ev: AdvisoryEvent, findings: Finding[], pullFiles: () => Promise<GhPullFile[]>): Promise<number> {
  const key = { githubRepoId: ev.repoId, number: ev.number };
  try {
    const rows = (await listComments(env.DB, key)).filter((c) => c.kind.startsWith("advisory-line:"));
    // A claim whose comment never came is not said: claimComment takes it again once it is old enough.
    const said = new Set(rows.filter((c) => c.comment_id !== null).map((c) => c.kind));
    const room = Math.min(MAX_LINE_COMMENTS, MAX_LINE_COMMENTS_PER_PULL - rows.length);
    const files = new Map((await pullFiles()).map((f) => [f.filename, f]));
    const wanted: Array<{ f: Finding; kind: string }> = [];
    for (const f of findings) {
      if (wanted.length >= room) break;
      const patch = files.get(f.file)?.patch;
      if (!f.line || !commentableLines(patch).has(f.line)) continue;
      const kind = lineKind(f, lineText(patch, f.line) ?? String(f.line));
      if (said.has(kind) || wanted.some((w) => w.kind === kind)) continue;
      if (await claimComment(env.DB, key, kind, null)) wanted.push({ f, kind });
    }
    if (!wanted.length) return 0;
    try {
      const reviewId = await createReview(token, ev.fullName, ev.number, {
        commit_id: ev.headSha,
        body: `The Voxium advisory review has ${wanted.length} note${wanted.length === 1 ? "" : "s"} on these lines. None of them blocks.`,
        comments: wanted.map(({ f, kind }) => ({ path: f.file, line: f.line, side: "RIGHT" as const, body: renderLineComment(f, kind) })),
      });
      const posted = await listReviewComments(token, ev.fullName, ev.number, reviewId);
      for (const { kind } of wanted) {
        const c = posted.find((p) => p.body.includes(marker(kind)));
        await setComment(env.DB, key, kind, c?.id ?? null, c ? "open" : "deleted");
      }
      return wanted.length;
    } catch (err) {
      for (const { kind } of wanted) await releaseComment(env.DB, key, kind);
      throw err;
    }
  } catch (err) {
    console.error("voxium could not comment on the lines of the advisory review", ev.fullName, ev.number, (err as Error).message);
    return 0;
  }
}
