import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/env";
import { CHAT_NAMES, type ChatKind } from "@/lib/chat-channels";
import { isChatWebhook, saveChannel, saveNotifications, getNotifications, slackText, testChannel, type NotifyEvent } from "@/lib/notify";
import { openOwnedOrg } from "@/lib/open-org";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";
import { audit } from "@/lib/store";
import { needPlan } from "@/lib/billing";

export const dynamic = "force-dynamic";

const KINDS: ChatKind[] = ["slack", "teams", "discord"];
const WRONG: Record<ChatKind, string> = {
  slack: "That is not a Slack incoming webhook. It starts with https://hooks.slack.com/services/.",
  teams: "That is not a Microsoft Teams webhook. Make one with the Workflows app in Teams: its address is on logic.azure.com or api.powerplatform.com. The older ones on webhook.office.com no longer work.",
  discord: "That is not a Discord webhook. It starts with https://discord.com/api/webhooks/.",
};

/**
 * An Owner, confirmed with GitHub now, sets the organization's Slack, Teams and Discord webhooks and the events they
 * get, removes one, or sends a test message to one. An address is kept encrypted and never shown again in full.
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
    const given = KINDS.map((kind) => ({ kind, url: text(kind).trim() })).filter((g) => g.url);
    for (const { kind, url } of given) if (!isChatWebhook(kind, url)) return back(page, WRONG[kind]);
    const now = await getNotifications(env.DB, org.id);
    for (const { kind } of given) {
      if (now.channels[kind] !== null) continue;
      const why = await needPlan(env, org.id, "team", `${CHAT_NAMES[kind]} notifications`);
      if (why) return back(page, why);
    }
    await saveNotifications(env, org.id, user.id, given.find((g) => g.kind === "slack")?.url, events);
    for (const { kind, url } of given) if (kind !== "slack") await saveChannel(env, org.id, user.id, kind, url);
    await audit(env.DB, org.id, user.id, "notifications_changed", given.length ? given.map((g) => `${g.kind} webhook set`).join(", ") : "events changed");
    return back(page);
  }
  // A form from before there were other channels names none, and means Slack.
  const kind = KINDS.find((k) => k === (text("channel") || "slack"));
  if (!kind) return back(page, "Unknown channel.");
  if (action === "remove") {
    if (kind === "slack") await saveNotifications(env, org.id, user.id, null, (await getNotifications(env.DB, org.id)).events);
    else await saveChannel(env, org.id, user.id, kind, null);
    await audit(env.DB, org.id, user.id, "notifications_changed", `${kind} webhook removed`);
    return back(page);
  }
  if (action === "test") {
    const ok = await testChannel(env, org.id, kind, `Voxium can post here: notifications for ${slackText(org.account_login)} are set up.`);
    return ok ? back(`/orgs/${org.id}/settings?sent=${kind === "slack" ? 1 : kind}#notifications`) : back(page, `${CHAT_NAMES[kind]} did not take the test message. Check the webhook.`);
  }
  return back(page, "Unknown action.");
}
