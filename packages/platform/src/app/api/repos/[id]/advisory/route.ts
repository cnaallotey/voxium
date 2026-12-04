import { NextResponse, type NextRequest } from "next/server";
import { canManage, githubStanding, resolveRole } from "@/lib/access";
import { setAdvisory } from "@/lib/advisory";
import { setAiFixes } from "@/lib/ai-fixes";
import { getEnv } from "@/lib/env";
import { openRepo } from "@/lib/open-repo";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";
import { audit } from "@/lib/store";
import { needPlan } from "@/lib/billing";

export const dynamic = "force-dynamic";

/**
 * Turn the advisory review of pull requests, or the AI fix suggestions (feature "fixes"), on or off for a repository.
 * Both send changed code to the model's provider, so they are off until an Owner or Team Leader with write access,
 * confirmed with GitHub now, turns them on.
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
  const { user, org, repo, role, level, token } = open;
  const fields = await readForm(req);
  const fixes = fields?.find(([k]) => k === "feature")?.[1] === "fixes";
  const page = `/repos/${repo.id}/settings#${fixes ? "ai-fixes" : "advisory"}`;
  const what = fixes ? "the AI fix suggestions" : "the advisory review";
  if (!fields) return back(page, "The form was too large or not sent from Voxium.");
  const action = fields.find(([k]) => k === "action")?.[1];
  if (action !== "on" && action !== "off") return back(page, "Unknown action.");
  try {
    if (!canManage(resolveRole(await githubStanding(token, org, user), role)) || level === "read") {
      return back(page, `Only an Owner or Team Leader with write access can turn ${what} on or off.`);
    }
  } catch {
    return back(page, "GitHub could not confirm your role. Try again.");
  }
  const on = fixes ? repo.ai_fixes_enabled === 1 : repo.advisory_enabled === 1;
  if (action === "on" && !on) {
    const why = await needPlan(env, org.id, "team", fixes ? "AI fix suggestions" : "The advisory review");
    if (why) return back(page, why);
  }
  if (fixes) await setAiFixes(env.DB, repo.id, action === "on");
  else await setAdvisory(env.DB, repo.id, action === "on");
  const event = fixes ? (action === "on" ? "ai_fixes_enabled" : "ai_fixes_disabled") : action === "on" ? "advisory_enabled" : "advisory_disabled";
  await audit(env.DB, org.id, user.id, event, repo.full_name);
  return back(page);
}
