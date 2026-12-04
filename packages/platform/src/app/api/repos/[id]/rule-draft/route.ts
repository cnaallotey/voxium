import { ARCH_FILE_PATH } from "@voxium/core";
import { NextResponse, type NextRequest } from "next/server";
import { anthropicModel } from "@/lib/advisory";
import { parseArch } from "@/lib/analysis";
import { getEnv } from "@/lib/env";
import { getBranchSha, getFileAtRef } from "@/lib/github";
import { openRepo } from "@/lib/open-repo";
import { claimDraft, draftRule, encodeDraft, MAX_SENTENCE, MIN_SENTENCE } from "@/lib/rule-draft";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";
import { audit } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * Draft a rule from a sentence, for anyone who may propose. The sentence and the rules on the default branch (names,
 * paths and descriptions, never code) go to the model; what comes back is checked like any rule and only filled into
 * the proposal form on the proposals page. Nothing of either is stored, only that a draft was made, for the daily caps.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const env = getEnv();
  const back = (path: string, error?: string) => {
    const url = new URL(path, env.APP_URL);
    if (error) url.searchParams.set("error", error);
    return NextResponse.redirect(url, 303);
  };
  if (!fromThisSite(req, env.APP_URL)) return back("/dashboard", "That request did not come from Voxium.");
  const open = await openRepo((await params).id);
  if (!open) return back("/dashboard", "Repository not found.");
  const { user, org, repo, token } = open;
  const page = `/repos/${repo.id}/proposals`;
  const fields = await readForm(req);
  if (!fields) return back(page, "The form was too large or not sent from Voxium.");
  const sentence = (fields.find(([k]) => k === "sentence")?.[1] ?? "").trim();
  // From "Make it checkable" next to an advisory rule: the same draft, but an advisory rule is no answer.
  const checkable = fields.some(([k, v]) => k === "checkable" && v === "1");
  if (sentence.length < MIN_SENTENCE || sentence.length > MAX_SENTENCE) return back(`${page}#describe`, `Describe the rule in ${MIN_SENTENCE} to ${MAX_SENTENCE} characters.`);
  if (!env.ANTHROPIC_API_KEY) return back(`${page}#describe`, "This Voxium has no model key, so rules cannot be drafted from words. Use the editor below.");

  try {
    const current = parseArch(await getFileAtRef(token, repo.full_name, ARCH_FILE_PATH, await getBranchSha(token, repo.full_name, repo.default_branch)));
    if (!current) return back(page, "Voxium is not set up on the default branch, or its rules are invalid.");
    if (!(await claimDraft(env.DB, org.id, user.id))) return back(`${page}#describe`, "That is as many rules as can be drafted today. Try again tomorrow, or use the editor below.");
    const draft = await draftRule(current, sentence, anthropicModel(env.ANTHROPIC_API_KEY), undefined, { checkable });
    await audit(env.DB, org.id, user.id, "rule_drafted", repo.full_name);
    if (!draft.ok) {
      const url = new URL(`${page}#describe`, env.APP_URL);
      url.searchParams.set("error", draft.reason);
      url.searchParams.set("sentence", sentence);
      return NextResponse.redirect(url, 303);
    }
    const url = new URL(`${page}#describe`, env.APP_URL);
    url.searchParams.set("draft", encodeDraft({ rule: draft.rule, explanation: draft.explanation, sentence }, env.SESSION_SECRET));
    return NextResponse.redirect(url, 303);
  } catch (err) {
    console.error("rule draft failed", repo.full_name, (err as Error).message);
    return back(`${page}#describe`, "The rule could not be drafted. Try again.");
  }
}
