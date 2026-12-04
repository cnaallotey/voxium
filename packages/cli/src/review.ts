import Anthropic from "@anthropic-ai/sdk";
import { advisoryRules, parseUnifiedDiff, review, type CallModel, type Review } from "@voxium/core";
import { diffSince, loadArchitecture } from "@voxium/core/node";
import { randomUUID } from "node:crypto";
import { ghProperty, ghText, print, printInLog } from "./output.js";

/*
 * voxium review: the advisory review of the platform, on a local diff, with the user's own Anthropic key. It reads the
 * advisory rules of voxium/architecture.json, diffs the work tree against where it branched off a ref, sends that diff to
 * Anthropic and prints what the model found. It only advises: it exits 0 whatever it finds, unless asked otherwise.
 */

/** The model of the review, the platform's. */
export const REVIEW_MODEL = "claude-sonnet-5-5";

export interface ReviewArgs {
  root: string;
  format: string;
  base?: string;
  model?: string;
  failOnFindings?: boolean;
}

/** A call to Claude with structured output and the server-side fallback on a refusal. */
export function claudeModel(apiKey: string, model: string): CallModel {
  const client = new Anthropic({ apiKey, maxRetries: 2, timeout: 120_000 });
  return async ({ system, user, schema }) => {
    const res = await client.beta.messages.create({
      model,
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

/** The base to compare with: the one given, or the remote's default branch, or main. */
function baseOf(args: ReviewArgs): string {
  return args.base ?? "origin/HEAD";
}

export async function runReview(args: ReviewArgs, call?: CallModel, env: NodeJS.ProcessEnv = process.env): Promise<number> {
  if (args.format !== "text" && args.format !== "json" && args.format !== "github") throw new Error("review prints text, json or github.");
  const arch = loadArchitecture(args.root);
  const rules = advisoryRules(arch);
  if (!rules.length) {
    console.error("voxium/architecture.json has no advisory rules, so there is nothing to review. Write one with type \"advisory\".");
    return 0;
  }
  const model = args.model ?? REVIEW_MODEL;
  const key = env.ANTHROPIC_API_KEY;
  if (!call && !key) throw new Error("Set ANTHROPIC_API_KEY to your Anthropic API key. It is only read from the environment, so that it is not in your shell history.");

  let base = baseOf(args);
  let text: string;
  try {
    text = diffSince(args.root, base);
  } catch (err) {
    if (args.base) throw err;
    base = "main";
    text = diffSince(args.root, base);
  }
  const files = parseUnifiedDiff(text);
  const withPatch = files.filter((f) => f.patch);
  if (!withPatch.length) {
    console.error(`Nothing changed since ${base} that can be reviewed.`);
    if (args.format === "json") console.log(JSON.stringify({ ok: true, findings: [], files: 0, omitted: 0 }, null, 2));
    return 0;
  }
  // On stderr, so that json stays json.
  console.error(`Sending the changes to ${withPatch.length} file(s) since ${base} and ${rules.length} advisory rule(s) to Anthropic (${model}).`);

  let result: Review;
  try {
    result = await review(rules, files, call ?? claudeModel(key!, model), randomUUID());
  } catch (err) {
    throw new Error(`The review could not be made: ${(err as Error).message}`);
  }

  if (args.format === "json") console.log(JSON.stringify(result, null, 2));
  else if (args.format === "github") {
    if (!result.ok) printInLog(`::warning title=Voxium advisory review::${ghText(result.reason)}`);
    else
      for (const f of result.findings) {
        const at = `file=${ghProperty(f.file)}${f.line ? `,line=${f.line}` : ""}`;
        console.log(`::warning ${at},title=${ghProperty(`${f.rule} (advisory)`)}::${ghText(f.concern)}`);
      }
  } else if (!result.ok) {
    print(`Not reviewed: ${result.reason}`);
  } else {
    print(result.findings.length ? `${result.findings.length} advisory concern(s), not blocking:` : "Nothing in the diff seems to go against the advisory rules.");
    for (const f of result.findings) {
      print(`  ${f.rule}  ${f.file}${f.line ? `:${f.line}` : ""}`);
      print(`         ${f.concern}`);
    }
    if (result.omitted) print(`${result.omitted} changed file(s) were not reviewed, to keep the review within its size.`);
    if (result.failed) print(`${result.failed} changed file(s) could not be reviewed. Run it again.`);
    print(`Reviewed by ${model}, which can be wrong.`);
  }
  if (!result.ok) return 2;
  return args.failOnFindings && result.findings.length ? 1 : 0;
}
