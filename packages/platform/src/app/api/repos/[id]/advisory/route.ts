import { NextResponse, type NextRequest } from "next/server";
import { canManage, githubStanding, resolveRole } from "@/lib/access";
import { setAdvisory } from "@/lib/advisory";
import { getEnv } from "@/lib/env";
import { openRepo } from "@/lib/open-repo";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";
import { audit } from "@/lib/store";
import { needPlan } from "@/lib/billing";

export const dynamic = "force-dynamic";

/**
 * Turn the advisory review of pull requests on or off for a repository. It sends each pull request's diff to the model's
 * provider, so it is off until an Owner or Team Leader with write access, confirmed with GitHub now, turns it on.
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
  const page = `/repos/${repo.id}/settings#advisory`;
  const fields = await readForm(req);
  if (!fields) return back(page, "The form was too large or not sent from Voxium.");
  const action = fields.find(([k]) => k === "action")?.[1];
  if (action !== "on" && action !== "off") return back(page, "Unknown action.");
  try {
    if (!canManage(resolveRole(await githubStanding(token, org, user), role)) || level === "read") {
      return back(page, "Only an Owner or Team Leader with write access can turn the advisory review on or off.");
    }
  } catch {
    return back(page, "GitHub could not confirm your role. Try again.");
  }
  if (action === "on" && !repo.advisory_enabled) {
    const why = await needPlan(env, org.id, "team", "The advisory review");
    if (why) return back(page, why);
  }
  await setAdvisory(env.DB, repo.id, action === "on");
  await audit(env.DB, org.id, user.id, action === "on" ? "advisory_enabled" : "advisory_disabled", repo.full_name);
  return back(page);
}
