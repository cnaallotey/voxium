import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/env";
import { setLeaderRepos } from "@/lib/leader-scope";
import { openOwnedOrg } from "@/lib/open-org";
import { fromThisSite } from "@/lib/same-origin";
import { audit, listPeople } from "@/lib/store";

export const dynamic = "force-dynamic";

/** Whether any of the chosen repositories belongs to the organization. */
async function chosenHere(db: Parameters<typeof setLeaderRepos>[0], orgId: number, ids: number[]): Promise<boolean> {
  const valid = ids.filter((n) => Number.isSafeInteger(n) && n > 0).slice(0, 200);
  if (!valid.length) return false;
  const row = await db.prepare(`SELECT 1 FROM repos WHERE org_id = ? AND id IN (${valid.map(() => "?").join(",")}) LIMIT 1`).bind(orgId, ...valid).first();
  return row !== null;
}

/** An Owner chooses which repositories a Team Leader leads: all of them, or only some. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const env = getEnv();
  const back = (path: string, error?: string) => {
    const url = new URL(path, env.APP_URL);
    if (error) url.searchParams.set("error", error);
    return NextResponse.redirect(url, 303);
  };
  if (!fromThisSite(req, env.APP_URL)) return back("/dashboard", "That request did not come from Voxium.");
  const open = await openOwnedOrg((await params).id);
  if (!open) return back("/dashboard", "Organization not found.");
  const { user, org } = open;
  const page = `/orgs/${org.id}`;
  const form = await req.formData();
  const person = (await listPeople(env.DB, org.id)).find((p) => String(p.user_id) === form.get("user"));
  if (!person || person.role !== "team_leader") return back(page, "Only a Team Leader can be given repositories to lead.");
  const scope = form.get("scope");
  if (scope !== "all" && scope !== "some") return back(page, "Choose all repositories or some.");
  const chosen = scope === "all" ? null : form.getAll("repo").map((v) => Number(v));
  if (chosen && !chosen.length) return back(page, "Choose at least one repository, or all of them.");
  try {
    if (chosen && !(await chosenHere(env.DB, org.id, chosen))) return back(page, "None of those repositories belong to this organization.");
    const stored = await setLeaderRepos(env.DB, org.id, person.user_id, chosen);
    await audit(env.DB, org.id, user.id, "leader_repos_changed", `${person.login} (${person.github_id}) leads ${stored ? `repositories ${stored.join(", ")}` : "all repositories"}`);
    return back(page);
  } catch (err) {
    console.error("leader scope change failed", org.account_login, err);
    return back(page, "Voxium could not save that. Nothing was changed. Try again.");
  }
}
