import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/env";
import { fromThisSite } from "@/lib/same-origin";
import { draftHash, openSetup, readForm, type StoredDraft } from "@/lib/setup";
import { applyToDraft } from "@/lib/setup-ai";
import { audit, getSetupDraft, updateSetupDraft } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * Apply one suggestion of the AI setup assistant to the setup draft, for whoever may set up Voxium. The suggestion is
 * checked again against the draft as it is now; the draft only changes while it is still the one the page showed.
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
  const row = await getSetupDraft(env.DB, repo.id);
  if (!row) return back(page);
  const fields = await readForm(req);
  const value = (k: string) => fields?.find(([n]) => n === k)?.[1];
  if (!fields || value("draft") !== (await draftHash(row))) {
    return back(page, "The draft changed since you opened it, perhaps by someone else. Look at it again first.", "assistant");
  }
  const index = value("index");
  if (!index || !/^\d{1,2}$/.test(index)) return back(page, "Unknown suggestion.", "assistant");
  const applied = applyToDraft(JSON.parse(row.draft_json) as StoredDraft, Number(index));
  if (!applied.ok) return back(page, applied.reason, "assistant");
  if (!(await updateSetupDraft(env.DB, repo.id, row.draft_json, JSON.stringify(applied.draft)))) {
    return back(page, "The draft changed meanwhile. Look at it again first.", "assistant");
  }
  await audit(env.DB, org.id, user.id, "ai_setup_applied", `${repo.full_name}: ${applied.label}`);
  return back(page, undefined, "assistant");
}
