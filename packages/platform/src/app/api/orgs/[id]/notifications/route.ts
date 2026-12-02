import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/env";
import { isSlackWebhook, notifyOrg, saveNotifications, getNotifications, type NotifyEvent } from "@/lib/notify";
import { openOwnedOrg } from "@/lib/open-org";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";
import { audit } from "@/lib/store";
import { needPlan } from "@/lib/billing";

export const dynamic = "force-dynamic";

/**
 * An Owner, confirmed with GitHub now, sets the organization's Slack webhook and the events it gets, removes it, or
 * sends a test message. The address is kept encrypted and never shown again in full.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const env = getEnv();
  const back = (path: string, error?: string) => {
    const url = new URL(path, env.APP_URL);
    if (error) url.searchParams.set("error", error);
    return NextResponse.redirect(url, 303);
  };
  if (!fromThisSite(req, env.APP_URL)) return back("/dashboard", "That request did not come from Voxium.");
  const open = await openOwnedOrg((await params).id);
  if (!open) return back("/dashboard", "Only an Owner of the organization can change its notifications.");
  const { user, org } = open;
  const page = `/orgs/${org.id}/settings#notifications`;
  const fields = await readForm(req);
  if (!fields) return back(page, "The form was too large or not sent from Voxium.");
  const text = (k: string) => fields.find(([name]) => name === k)?.[1] ?? "";
  const action = text("action");
  const events: Record<NotifyEvent, boolean> = { proposal: text("proposal") === "on", violation: text("violation") === "on", expiring: text("expiring") === "on", contract: text("contract") === "on" };

  if (action === "save") {
    const url = text("slack").trim();
    if (url && !isSlackWebhook(url)) return back(page, "That is not a Slack incoming webhook. It starts with https://hooks.slack.com/services/.");
    if (url && !(await getNotifications(env.DB, org.id)).slack) {
      const why = await needPlan(env, org.id, "team", "Slack notifications");
      if (why) return back(page, why);
    }
    await saveNotifications(env, org.id, user.id, url || undefined, events);
    await audit(env.DB, org.id, user.id, "notifications_changed", url ? "slack webhook set" : "events changed");
    return back(page);
  }
  if (action === "remove") {
    const now = await getNotifications(env.DB, org.id);
    await saveNotifications(env, org.id, user.id, null, now.events);
    await audit(env.DB, org.id, user.id, "notifications_changed", "slack webhook removed");
    return back(page);
  }
  if (action === "test") {
    const ok = await notifyOrg(env, org.id, "proposal", `Voxium can post here: notifications for ${org.account_login} are set up.`);
    return ok ? back(`${page.replace("#notifications", "")}?sent=1#notifications`) : back(page, "Slack did not take the test message. Check the webhook, and that the proposals event is on.");
  }
  return back(page, "Unknown action.");
}
