import { NextResponse, type NextRequest } from "next/server";
import { canManage, githubStanding, resolveRole } from "@/lib/access";
import { getEnv } from "@/lib/env";
import { getBadge, turnBadgeOff, turnBadgeOn } from "@/lib/health-badge";
import { openRepo } from "@/lib/open-repo";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";
import { audit } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * Turn a repository's score badge on, give it a new address, or turn it off. For an Owner, or a Team Leader of this
 * repository, with write access, confirmed with GitHub now: the badge shows the score to anyone who has its address.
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
  const page = `/repos/${repo.id}/settings#badge`;
  const fields = await readForm(req);
  if (!fields) return back(page, "The form was too large or not sent from Voxium.");
  try {
    // openRepo's role is the one in this repository: a Team Leader of others is a Member here.
    if (!canManage(resolveRole(await githubStanding(token, org, user), role)) || level === "read") {
      return back(page, "Only an Owner, or a Team Leader of this repository, with write access can change its badge.");
    }
  } catch {
    return back(page, "GitHub could not confirm your role. Try again.");
  }
  const action = fields.find(([name]) => name === "action")?.[1];
  const was = await getBadge(env.DB, repo.id);
  if (action === "on" || action === "renew") {
    // A second click on "Turn on" keeps the address that may already be in a README.
    if (action === "on" && was) return back(page);
    await turnBadgeOn(env.DB, repo.id, org.id, user.id);
    await audit(env.DB, org.id, user.id, was ? "score_badge_renewed" : "score_badge_on", repo.full_name);
    return back(page);
  }
  if (action === "off") {
    await turnBadgeOff(env.DB, repo.id);
    if (was) await audit(env.DB, org.id, user.id, "score_badge_off", repo.full_name);
    return back(page);
  }
  return back(page, "Unknown action.");
}
