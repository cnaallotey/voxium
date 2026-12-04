import { ADVISORY_MODEL, numberedPatch, type CallModel } from "./advisory";
import { postKindComment, type AdvisoryEvent } from "./advisory-job";
import { ask, claimPrRun, claudeCall, fence, line, list, releasePrRun, UNTRUSTED } from "./ai";
import type { PrCheckOutcome } from "./analysis";
import { reviewAllowance, reviewsHeadsUp } from "./billing";
import type { D1Database } from "./d1";
import type { Env } from "./env";
import { getPull, type GhPullFile } from "./github";
import { code, plain } from "./markdown";
import { listComments, type RepoRow } from "./store";

/*
 * AI fix suggestions: for each new violation that blocks a pull request, a model suggests a concrete fix, in one comment
 * that is edited on each push. It sends the changed lines of the files that break a rule, so it is off until a Team
 * Leader turns it on. The verdict never depends on it, and what the model says goes to the pull request only.
 */

export const FIXES_COMMENT = "ai-fixes";
/** The most violations one run asks about, and the most of a file's patch, and of all of them, sent with them. */
export const MAX_FIX_VIOLATIONS = 6;
/**
 * The model of fix suggestions: the one of the advisory review, since both run after the webhook, where a Worker has
 * about 30 seconds, and an answer has to come within the call's 20.
 */
export const FIXES_MODEL = ADVISORY_MODEL;
const MAX_PATCH_CHARS = 8_000;
const MAX_TOTAL_CHARS = 40_000;
const MAX_ADVICE = 500;
const MAX_CODE = 800;
const MAX_CODE_LINES = 20;

type Violation = PrCheckOutcome["newViolations"][number];
export interface Fix {
  violation: Violation;
  advice: string;
  code: string;
}
export type FixResult = { ok: true; fixes: Fix[]; asked: number } | { ok: false; reason: string };

const SYSTEM = [
  "You help a developer fix the architecture violations Voxium found in their pull request.",
  "For each violation, suggest the smallest change that makes the code follow the rule: say what to change in one to three sentences, and give the changed code, at most 15 lines, only when it helps, without explanation inside it. Be brief.",
  "Never suggest weakening, removing or excepting the rule, or silencing the check. When you cannot tell how to fix one, leave it out.",
  "Lines in the diff that are in the new file start with their line number and a tab.",
  UNTRUSTED,
].join(" ");

/** The request: the violations as Voxium states them, and the numbered patches of their files, fenced as data. */
export function fixRequest(violations: Violation[], files: GhPullFile[], nonce: string): { system: string; user: string; schema: Record<string, unknown> } {
  const byName = new Map(files.map((f) => [f.filename, f]));
  const listed = violations.map((v, i) => `V${i + 1}: rule ${v.ruleId} in ${v.file}${v.line ? ` at line ${v.line}` : ""}. ${v.message} Why the rule exists: ${v.rationale} Voxium's hint: ${v.fix}`);
  const patches: string[] = [];
  let used = 0;
  for (const name of new Set(violations.map((v) => v.file))) {
    const patch = byName.get(name)?.patch;
    if (!patch) continue;
    const text = numberedPatch(patch).slice(0, MAX_PATCH_CHARS);
    if (used + text.length > MAX_TOTAL_CHARS) break;
    used += text.length;
    patches.push(fence("diff", nonce, `file: ${name}\n${text}`));
  }
  return {
    system: SYSTEM,
    user: `The violations, as Voxium found them:\n${fence("violations", nonce, listed.join("\n"))}\n\nThe changes to their files:\n${patches.join("\n") || "(none could be sent)"}`,
    schema: {
      type: "object",
      properties: {
        fixes: {
          type: "array",
          items: {
            type: "object",
            properties: {
              violation: { type: "string", enum: violations.map((_, i) => `V${i + 1}`) },
              advice: { type: "string" },
              code: { type: "string", description: "The changed code, or an empty string." },
            },
            required: ["violation", "advice", "code"],
            additionalProperties: false,
          },
        },
      },
      required: ["fixes"],
      additionalProperties: false,
    },
  };
}

/** Code from the model, kept to a size a comment can hold, without characters that steer a viewer. */
function cleanCode(v: unknown): string {
  if (typeof v !== "string") return "";
  const lines = v.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, "").replace(/\s+$/, "").split("\n");
  return lines.slice(0, MAX_CODE_LINES).join("\n").slice(0, MAX_CODE);
}

/** Ask for fixes. Never throws for what the model says; one fix a violation, only for the violations asked about. */
export async function suggestFixes(violations: Violation[], files: GhPullFile[], call: CallModel, nonce: string = crypto.randomUUID()): Promise<FixResult> {
  const asked = violations.slice(0, MAX_FIX_VIOLATIONS);
  if (!asked.length) return { ok: true, fixes: [], asked: 0 };
  const answer = await ask(call, fixRequest(asked, files, nonce));
  if (!answer.ok) return answer;
  const seen = new Set<number>();
  const fixes = list(answer.value.fixes, asked.length, (f): Fix | null => {
    const m = typeof f.violation === "string" ? /^V(\d{1,2})$/.exec(f.violation) : null;
    const i = m ? Number(m[1]) - 1 : -1;
    const advice = line(f.advice, MAX_ADVICE);
    if (i < 0 || i >= asked.length || seen.has(i) || !advice) return null;
    seen.add(i);
    return { violation: asked[i], advice, code: cleanCode(f.code) };
  });
  return { ok: true, fixes, asked: asked.length };
}

/** A fenced block with a fence longer than any run of backticks in the code, so it cannot end early. */
function codeBlock(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const f = "`".repeat(Math.max(3, longest + 1));
  return `${f}\n${text}\n${f}`;
}

export function renderFixes(result: FixResult | { ok: true; fixes: []; asked: 0; clean: true }, headSha: string, model: string = FIXES_MODEL): string {
  const out = ["### 🛠️ Voxium fix suggestions (AI, not blocking)", "", `Commit ${code(headSha.slice(0, 7))}`, ""];
  if (!result.ok) out.push(plain(result.reason), "");
  else if ("clean" in result) out.push("No new violations block this pull request any more.", "");
  else if (!result.fixes.length) out.push("The AI had no fix to suggest for these violations. The check's own hints say what each rule wants.", "");
  else {
    for (const f of result.fixes) {
      const v = f.violation;
      out.push(`#### ${plain(v.ruleId)}: ${code(v.line ? `${v.file}:${v.line}` : v.file)}`, "", plain(f.advice), "");
      if (f.code) out.push(codeBlock(f.code), "");
    }
    if (result.asked > result.fixes.length) out.push(`No suggestion for ${result.asked - result.fixes.length} of the violations asked about.`, "");
  }
  out.push(`_Suggested by ${model}, which can be wrong: check a suggestion before you use it. The \`voxium/rules\` status decides, not this comment, and Voxium keeps none of it._`);
  return out.join("\n");
}

export async function setAiFixes(db: D1Database, repoId: number, on: boolean): Promise<void> {
  await db.prepare("UPDATE repos SET ai_fixes_enabled = ? WHERE id = ?").bind(on ? 1 : 0, repoId).run();
}

/**
 * Fix suggestions for a pull request into the default branch of a repository that turned them on: once a commit, within
 * the daily cap and the organization's AI reviews. A pull request without blocking violations gets no call; an earlier
 * comment is then edited to say so.
 */
export async function runFixes(
  env: Env,
  token: string,
  ev: AdvisoryEvent,
  repo: RepoRow,
  outcome: PrCheckOutcome,
  pullFiles: () => Promise<GhPullFile[]>,
  call: CallModel | null = env.ANTHROPIC_API_KEY ? claudeCall(env.ANTHROPIC_API_KEY, { model: FIXES_MODEL, maxTokens: 3000 }) : null,
): Promise<FixResult | null> {
  if (!call || repo.ai_fixes_enabled !== 1 || ev.baseRef !== ev.defaultBranch) return null;
  const blocking = outcome.newViolations.filter((v) => v.severity !== "warn");
  const key = { githubRepoId: ev.repoId, number: ev.number };
  if (!blocking.length) {
    // Only edit a comment that is there; a clean pull request never gets a new one.
    if (outcome.state === "success" && (await listComments(env.DB, key)).some((c) => c.kind === FIXES_COMMENT && c.comment_id && c.state !== "deleted") && (await stillHead(token, ev))) {
      await postKindComment(env, token, ev, FIXES_COMMENT, renderFixes({ ok: true, fixes: [], asked: 0, clean: true }, ev.headSha), { editOnly: true });
    }
    return null;
  }
  const allowance = await reviewAllowance(env, repo.org_id);
  if (!allowance.ok) {
    // Said once a commit, so that a suggestion of an earlier commit is not taken for one of this.
    if ((await claimPrRun(env.DB, repo.id, ev.headSha, "fixes-paused")) && (await stillHead(token, ev))) {
      await postKindComment(env, token, ev, FIXES_COMMENT, renderFixes({ ok: false, reason: allowance.reason! }, ev.headSha));
    }
    return null;
  }
  if (!(await claimPrRun(env.DB, repo.id, ev.headSha, "fixes"))) return null;
  await reviewsHeadsUp(env, repo.org_id, allowance.plan, allowance.used + 1, allowance.limit).catch(() => false);
  let result: FixResult;
  try {
    result = await suggestFixes(blocking, await pullFiles(), call);
  } catch (err) {
    console.error("voxium fix suggestions failed", ev.fullName, ev.number, (err as Error).message);
    result = { ok: false, reason: "No fixes could be suggested this time. It runs again on the next push." };
    // A run that did not finish is not counted against the month's AI reviews.
    await releasePrRun(env.DB, repo.id, ev.headSha, "fixes").catch(() => {});
  }
  // A slow run for a commit the pull request has moved on from does not replace what was said about the newer one.
  if (await stillHead(token, ev)) await postKindComment(env, token, ev, FIXES_COMMENT, renderFixes(result, ev.headSha));
  return result;
}

async function stillHead(token: string, ev: AdvisoryEvent): Promise<boolean> {
  try {
    const pull = await getPull(token, ev.fullName, ev.number);
    return !!pull && pull.state === "open" && pull.head.sha === ev.headSha;
  } catch {
    return false;
  }
}
