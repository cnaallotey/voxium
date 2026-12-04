import { NextResponse, type NextRequest } from "next/server";
import { claimCall, claudeCall } from "@/lib/ai";
import { getEnv } from "@/lib/env";
import { RULE_TYPES } from "@/lib/rule-draft";
import { fromThisSite } from "@/lib/same-origin";
import { draftHash, openSetup, readForm, type StoredDraft } from "@/lib/setup";
import { reviewSetup } from "@/lib/setup-ai";
import { audit, getSetupDraft, updateSetupDraft } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * Ask the AI setup assistant to review a setup draft, for whoever may set up Voxium. The draft's names, folders, rules and
 * counts go to the model, never code; what it suggests is checked and kept with the draft, to be applied one by one.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const env = getEnv();
  const back = (path: string, error?: string, hash = "") => {
    const url = new URL(path, env.APP_URL);
    if (error) url.searchParams.set("error", error);
    url.hash = hash;
    return NextResponse.redirect(url, 303);
  };
  if (!fromThisSite(req, env.APP_URL)) return back("/dashboard", "That request did not come from Voxium.");
  const access = await openSetup((await params).id);
  if (!access.ok) return back("/dashboard", access.error);
  const { user, org, repo } = access.open;
  const page = `/repos/${repo.id}/setup`;
  if (!env.ANTHROPIC_API_KEY) return back(page, "This Voxium has no AI key, so the assistant is off.");
  try {
    const row = await getSetupDraft(env.DB, repo.id);
    if (!row) return back(page);
    const fields = await readForm(req);
    if (!fields || fields.find(([k]) => k === "draft")?.[1] !== (await draftHash(row))) {
      return back(page, "The draft changed since you opened it, perhaps by someone else. Look at it again first.");
    }
    const draft = JSON.parse(row.draft_json) as StoredDraft;
    if (draft.opening) return back(page, "Voxium is opening the setup pull request from this draft. Wait until it is open.");
    if (!(await claimCall(env.DB, org.id, user.id, "setup_review"))) return back(page, "That is as many setup reviews as can be asked for today. Try again tomorrow.");
    const result = await reviewSetup(draft, RULE_TYPES, claudeCall(env.ANTHROPIC_API_KEY, { timeoutMs: 90_000 }), user.login);
    await audit(env.DB, org.id, user.id, "ai_setup_review", repo.full_name);
    if (!result.ok) return back(page, result.reason, "assistant");
    if (!(await updateSetupDraft(env.DB, repo.id, row.draft_json, JSON.stringify({ ...draft, assistant: result.assistant })))) {
      return back(page, "The draft changed while the assistant read it. Ask again.", "assistant");
    }
    return back(page, undefined, "assistant");
  } catch (err) {
    console.error("setup review failed", repo.full_name, (err as Error).message);
    return back(page, "The assistant could not review the draft. Try again.", "assistant");
  }
}
