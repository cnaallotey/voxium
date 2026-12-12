import { NextResponse, type NextRequest } from "next/server";
import { needPlan } from "@/lib/billing";
import { getEnv } from "@/lib/env";
import { leaderRepos } from "@/lib/leader-scope";
import { sealText } from "@/lib/notify";
import { openManagedOrg } from "@/lib/open-org";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";
import { audit } from "@/lib/store";
import { trackerClient, TrackerError } from "@/lib/ticket-clients";
import { deleteTracker, listTrackers, saveTracker } from "@/lib/ticket-store";
import { isEmail, isTrackerToken, jiraSite, type TrackerKind } from "@/lib/tickets";

export const dynamic = "force-dynamic";

const NAME: Record<TrackerKind, string> = { jira: "Jira", linear: "Linear" };

/**
 * Connect Jira Cloud or Linear to an organization, or disconnect it, for an Owner or a Team Leader of every repository,
 * confirmed with GitHub now: the credential serves the whole organization, so a Team Leader of some repositories only
 * cannot set it. Connecting asks the tracker who the credential is, and keeps it encrypted.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const env = getEnv();
  const back = (path: string, error?: string) => {
    const url = new URL(path, env.APP_URL);
    if (error) url.searchParams.set("error", error);
    return NextResponse.redirect(url, 303);
  };
  if (!fromThisSite(req, env.APP_URL)) return back("/dashboard", "That request did not come from Voxium.");
  const open = await openManagedOrg((await params).id);
  if (!open) return back("/dashboard", "Only an Owner or Team Leader of the organization can connect Jira or Linear.");
  const { user, org, role } = open;
  const page = `/orgs/${org.id}/settings#tickets`;
  if (role === "team_leader" && (await leaderRepos(env.DB, org.id, user.id)) !== null) {
    return back(page, "Only an Owner or a Team Leader of every repository can connect Jira or Linear. Choose a project for your repositories on their settings pages.");
  }
  const fields = await readForm(req);
  if (!fields) return back(page, "The form was too large or not sent from Voxium.");
  const text = (k: string) => (fields.find(([name]) => name === k)?.[1] ?? "").trim();
  const kind = text("kind");
  if (kind !== "jira" && kind !== "linear") return back(page, "Choose Jira or Linear.");
  const action = text("action");

  if (action === "disconnect") {
    if (await deleteTracker(env.DB, org.id, kind)) await audit(env.DB, org.id, user.id, "tracker_disconnected", NAME[kind]);
    return back(page);
  }
  if (action !== "connect") return back(page, "Unknown action.");

  const token = text("token");
  if (!isTrackerToken(token)) return back(page, kind === "jira" ? "That does not look like a Jira API token." : "That does not look like a Linear API key.");
  let site = "";
  let account: string | null = null;
  if (kind === "jira") {
    site = jiraSite(text("site")) ?? "";
    if (!site) return back(page, "Give your Jira Cloud site, such as https://your-team.atlassian.net.");
    account = text("email");
    if (!isEmail(account)) return back(page, "Give the email address of the Atlassian account the API token belongs to.");
  }
  const existing = (await listTrackers(env.DB, org.id)).find((t) => t.kind === kind);
  if (!existing) {
    const why = await needPlan(env, org.id, "team", `${NAME[kind]} tickets`);
    if (why) return back(page, why);
  }
  let who;
  try {
    who = await trackerClient({ kind, site, account, token }).whoami();
  } catch (err) {
    const status = err instanceof TrackerError ? err.status : 0;
    return back(
      page,
      status === 401 || status === 403 || status === 400
        ? `${NAME[kind]} did not take that ${kind === "jira" ? "email address and API token" : "API key"}.`
        : `${NAME[kind]} could not be reached. Try again.`,
    );
  }
  const newSite = kind === "jira" ? site : who.site;
  // Another site or workspace is another tracker: its tickets and projects are not those of the old one, so the old one
  // is disconnected first, and the repositories choose their project again.
  if (existing && existing.site !== newSite) await deleteTracker(env.DB, org.id, kind);
  await saveTracker(env.DB, {
    org_id: org.id,
    kind,
    site: newSite,
    account,
    display_name: who.name.slice(0, 120),
    token_enc: await sealText(env.SESSION_SECRET, token, kind),
    token_hint: `…${token.slice(-4)}`,
    connected_by: user.id,
  });
  await audit(env.DB, org.id, user.id, "tracker_connected", `${NAME[kind]} ${newSite}`);
  return back(page);
}
