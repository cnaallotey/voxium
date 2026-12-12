import { NextResponse, type NextRequest } from "next/server";
import { canManage, githubStanding, resolveRole } from "@/lib/access";
import { getEnv } from "@/lib/env";
import { openText } from "@/lib/notify";
import { openRepo } from "@/lib/open-repo";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";
import { audit } from "@/lib/store";
import { trackerClient, TrackerError } from "@/lib/ticket-clients";
import { runRepoTickets } from "@/lib/ticket-job";
import { deleteTarget, listTrackers, saveTarget } from "@/lib/ticket-store";
import { isJiraKey, isLinearKey } from "@/lib/tickets";

export const dynamic = "force-dynamic";

/** Requests one click may send to the tracker, besides GitHub's: within the free plan's 50 a request. */
const CLICK_REQUESTS = 30;

/**
 * Choose where a repository's tickets go (a Jira project or a Linear team of a tracker the organization connected) and
 * whether Voxium makes them on its own, stop sending them, or make them now. For an Owner, or a Team Leader of this
 * repository, with write access, confirmed with GitHub now.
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
  const page = `/repos/${repo.id}/settings#tickets`;
  const fields = await readForm(req);
  if (!fields) return back(page, "The form was too large or not sent from Voxium.");
  try {
    // openRepo's role is the one in this repository: a Team Leader of others is a Member here.
    if (!canManage(resolveRole(await githubStanding(token, org, user), role)) || level === "read") {
      return back(page, "Only an Owner, or a Team Leader of this repository, with write access can change its tickets.");
    }
  } catch {
    return back(page, "GitHub could not confirm your role. Try again.");
  }
  const text = (k: string) => (fields.find(([name]) => name === k)?.[1] ?? "").trim();
  const action = text("action");

  if (action === "remove") {
    await deleteTarget(env.DB, repo.id);
    await audit(env.DB, org.id, user.id, "tickets_target_changed", `${repo.full_name}: no tickets`);
    return back(page);
  }

  if (action === "create") {
    const run = await runRepoTickets(env, repo.id, { create: true, userId: user.id, maxRequests: CLICK_REQUESTS });
    if (run.skipped) return back(page, run.skipped);
    if (run.created) await audit(env.DB, org.id, user.id, "tickets_created", `${repo.full_name}: ${run.created}`);
    const url = new URL(`/repos/${repo.id}/settings`, env.APP_URL);
    url.searchParams.set("tickets", `${run.created}`);
    if (run.failed) url.searchParams.set("failed", `${run.failed}`);
    if (run.more) url.searchParams.set("more", "1");
    if (run.noDebt) url.searchParams.set("nodebt", "1");
    url.hash = "tickets";
    return NextResponse.redirect(url, 303);
  }

  if (action !== "save") return back(page, "Unknown action.");
  const kind = text("kind");
  const tracker = (await listTrackers(env.DB, org.id)).find((t) => t.kind === kind);
  if (!tracker) return back(page, "Connect Jira or Linear on the organization's settings page first.");
  const key = text("project");
  if (kind === "jira" ? !isJiraKey(key) : !isLinearKey(key)) {
    return back(page, kind === "jira" ? "Give the Jira project's key, such as ARCH." : "Give the Linear team's key, such as ENG.");
  }
  const secret = await openText(env.SESSION_SECRET, tracker.token_enc, tracker.kind);
  if (!secret) return back(page, "The tracker's credential cannot be read. Connect it again on the organization's settings page.");
  let project;
  try {
    project = await trackerClient({ kind: tracker.kind, site: tracker.site, account: tracker.account, token: secret }).project(key);
  } catch (err) {
    const status = err instanceof TrackerError ? err.status : 0;
    return back(page, status === 401 || status === 403 ? "The tracker no longer takes the credential. Connect it again on the organization's settings page." : "The tracker could not be reached. Try again.");
  }
  if (!project) return back(page, kind === "jira" ? `The API token cannot see a Jira project ${key}.` : `The API key cannot see a Linear team ${key}.`);
  let issueType: string | null = null;
  if (tracker.kind === "jira") {
    const askedFor = text("issue_type") || "Task";
    issueType = project.issueTypes.find((t) => t.toLowerCase() === askedFor.toLowerCase()) ?? null;
    if (!issueType) return back(page, `The project ${project.key} has no issue type ${askedFor.slice(0, 40)}. It has: ${project.issueTypes.slice(0, 8).join(", ") || "none"}.`);
  }
  await saveTarget(
    env.DB,
    {
      repo_id: repo.id,
      tracker_id: tracker.id,
      // Jira's API takes the project's key; Linear's the team's id.
      project: tracker.kind === "jira" ? project.key : project.id,
      project_key: project.key,
      project_name: project.name.slice(0, 200),
      issue_type: issueType,
      auto_debt: text("auto_debt") === "on" ? 1 : 0,
      auto_proposals: text("auto_proposals") === "on" ? 1 : 0,
    },
    user.id,
    new Date().toISOString().replace("T", " ").slice(0, 19),
  );
  await audit(env.DB, org.id, user.id, "tickets_target_changed", `${repo.full_name}: ${tracker.kind === "jira" ? "Jira" : "Linear"} ${project.key}`);
  return back(page);
}
