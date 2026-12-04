import Anthropic from "@anthropic-ai/sdk";
import { MAX_DIFF_CHARS, review as reviewDiff, type AdvisoryRule, type CallModel, type DiffFile, type Review } from "@voxium/core";
import type { D1Database } from "./d1";
import type { GhPullFile } from "./github";
import { code, plain } from "./markdown";

// The review itself is in core, shared with `voxium review`; this is what the platform adds: the model, the comment and the caps.
export { advisoryRules, cleanFindings, diffParts, MAX_DIFF_CHARS, MAX_PARTS, numberedPatch, reviewRequest } from "@voxium/core";
export type { AdvisoryRule, CallModel, Finding, Review } from "@voxium/core";

/** The model that reviews pull requests against advisory rules. */
export const ADVISORY_MODEL = "claude-sonnet-5-5";
export const ADVISORY_CONTEXT = "voxium/advisory";
/** The most reviews a repository gets in a day. */
export const MAX_REVIEWS_PER_DAY = 50;

/** The changed files whose patches fit the budget, in their order, and how many did not. Files without a patch are left out. */
export function diffBudget(files: GhPullFile[], max = MAX_DIFF_CHARS): { sent: GhPullFile[]; omitted: number } {
  const sent: GhPullFile[] = [];
  let used = 0;
  let omitted = 0;
  for (const f of files) {
    if (!f.patch) continue;
    if (used + f.patch.length + f.filename.length > max) {
      omitted++;
      continue;
    }
    used += f.patch.length + f.filename.length;
    sent.push(f);
  }
  return { sent, omitted };
}

/**
 * How long the model may take. The review runs after the webhook has been answered, where a Worker has about 30 seconds,
 * so the call is short and not retried: a review that runs out reports an error and runs again on the next push.
 */
export const MODEL_TIMEOUT_MS = 20_000;

/**
 * The call to Claude, with structured output so the answer is JSON that fits the schema, and the server-side fallback on
 * a refusal, so that a decline reruns the same request on a fallback model instead of ending the review.
 */
export function anthropicModel(apiKey: string): CallModel {
  const client = new Anthropic({ apiKey, maxRetries: 0, timeout: MODEL_TIMEOUT_MS });
  return async ({ system, user, schema }) => {
    const res = await client.beta.messages.create({
      model: ADVISORY_MODEL,
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system,
      messages: [{ role: "user", content: user }],
      output_config: { effort: "low", format: { type: "json_schema", schema } },
    });
    if (res.stop_reason === "refusal") return { text: null, refused: true };
    const text = res.content.find((b) => b.type === "text");
    return { text: text && text.type === "text" ? text.text : null, refused: false };
  };
}

/** Review a diff against the advisory rules, in parts when it is big. See `review` in core. */
export function review(rules: AdvisoryRule[], files: DiffFile[], call: CallModel, nonce: string = crypto.randomUUID()): Promise<Review> {
  return reviewDiff(rules, files, call, nonce);
}

/** The comment that says what the review found, always marked as advisory and not blocking. */
export function renderAdvisory(result: Review, headSha: string, rules: AdvisoryRule[]): string {
  const out = ["### 🔎 Voxium advisory review (not blocking)", "", `Commit ${code(headSha.slice(0, 7))} · ${rules.length} advisory rule${rules.length === 1 ? "" : "s"}`, ""];
  if (!result.ok) {
    out.push(plain(result.reason), "");
  } else if (!result.findings.length) {
    out.push("Nothing in the diff seems to go against the advisory rules.", "");
  } else {
    for (const f of result.findings) out.push(`* **${plain(f.rule)}** ${code(f.line ? `${f.file}:${f.line}` : f.file)}: ${plain(f.concern)}`);
    out.push("");
  }
  if (result.ok && result.omitted) out.push(`${result.omitted} changed file(s) were not reviewed, to keep the review within its size.`, "");
  if (result.ok && result.failed) out.push(`${result.failed} changed file(s) could not be reviewed this time. They are reviewed again on the next push.`, "");
  out.push(`_Reviewed by ${ADVISORY_MODEL}, which can be wrong. Advisory rules never change \`voxium/rules\`; what is said here is not stored by Voxium._`);
  return out.join("\n");
}

/**
 * Claim the one review of a commit, within a repository's daily cap. False when it was reviewed already, or the cap is
 * reached, so that pushes cannot run up the bill.
 */
export async function claimReview(db: D1Database, repoId: number, headSha: string): Promise<boolean> {
  const row = await db
    .prepare(
      `INSERT INTO advisory_runs (repo_id, head_sha) SELECT ?, ?
       WHERE (SELECT COUNT(*) FROM advisory_runs WHERE repo_id = ? AND created_at > datetime('now', '-1 day')) < ?
       ON CONFLICT (repo_id, head_sha) DO NOTHING RETURNING head_sha`,
    )
    .bind(repoId, headSha, repoId, MAX_REVIEWS_PER_DAY)
    .first<{ head_sha: string }>();
  return row !== null;
}

export async function setAdvisory(db: D1Database, repoId: number, on: boolean): Promise<void> {
  await db.prepare("UPDATE repos SET advisory_enabled = ? WHERE id = ?").bind(on ? 1 : 0, repoId).run();
}
