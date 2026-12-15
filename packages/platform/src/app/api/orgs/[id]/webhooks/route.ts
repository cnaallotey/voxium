import { NextResponse, type NextRequest } from "next/server";
import { needPlan } from "@/lib/billing";
import { getEnv } from "@/lib/env";
import { sealText } from "@/lib/notify";
import { openOwnedOrg } from "@/lib/open-org";
import { webhookUrl } from "@/lib/public-url";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";
import { escapeHtml, shownOnce } from "@/lib/shown-once";
import { audit } from "@/lib/store";
import { sendTest } from "@/lib/webhook-events";
import { isWebhookEvent } from "@/lib/webhook-payloads";
import { newSigningSecret } from "@/lib/webhook-sign";
import { deleteEndpoint, disableEndpoint, enableEndpoint, getEndpoint, insertEndpoint, MAX_ENDPOINTS, setEndpointEvents, setEndpointSecret } from "@/lib/webhook-store";

export const dynamic = "force-dynamic";

/**
 * An Owner, confirmed with GitHub now, adds a webhook endpoint, chooses its events, turns it on or off, replaces its
 * signing secret, sends a test or removes it. The address and the secret are kept encrypted; the secret is shown once.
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
  if (!open) return back("/dashboard", "Only an Owner of the organization can manage its webhooks.");
  const { user, org } = open;
  const settings = `/orgs/${org.id}/settings`;
  const page = `${settings}#webhooks`;
  const fields = await readForm(req);
  if (!fields) return back(page, "The form was too large or not sent from Voxium.");
  const text = (k: string) => (fields.find(([name]) => name === k)?.[1] ?? "").trim();
  const events = [...new Set(fields.filter(([name]) => name === "event").map(([, v]) => v))].filter(isWebhookEvent);
  const action = text("action");
  const show = (name: string, secret: string) =>
    shownOnce(req, {
      title: "Your signing secret",
      secret,
      intro: `For the webhook <strong>${escapeHtml(name)}</strong>. Your server checks with it that a delivery came from Voxium.`,
      keep: "Voxium keeps it encrypted and does not show it again. If it is lost, make a new one on the settings page.",
      scope: 'How to check a signature: <a href="/docs/webhooks-api#verify">the guide to webhooks</a>.',
      back: page,
      backLabel: "Back to the settings",
    });

  if (action === "create") {
    const name = text("name").replace(/[\s\p{C}\p{Z}]+/gu, " ");
    if (name.length < 2 || name.length > 60) return back(page, "Name the webhook in 2 to 60 characters, such as what receives it.");
    const url = webhookUrl(text("url"), env.APP_URL);
    if (!url) return back(page, "Give an https address on a public host name, without a user name, a port or a # part. Addresses inside a network are not accepted.");
    if (!events.length) return back(page, "Choose at least one event.");
    const why = await needPlan(env, org.id, "team", "Sending webhooks");
    if (why) return back(page, why);
    const secret = newSigningSecret();
    const host = new URL(url).hostname;
    const id = await insertEndpoint(env.DB, {
      org_id: org.id,
      name,
      url_enc: await sealText(env.SESSION_SECRET, url, "hook-url"),
      url_host: host,
      url_hint: `…${url.slice(-4)}`,
      secret_enc: await sealText(env.SESSION_SECRET, secret, "hook-secret"),
      events,
      created_by: user.id,
    });
    if (id === null) return back(page, `This organization has ${MAX_ENDPOINTS} webhooks already. Remove one first.`);
    await audit(env.DB, org.id, user.id, "webhook_created", `${name} (${host}): ${events.join(", ")}`);
    return show(name, secret);
  }

  const id = Number(text("endpoint"));
  const endpoint = Number.isInteger(id) ? await getEndpoint(env.DB, org.id, id) : null;
  if (!endpoint) return back(page, "That webhook was not found.");
  const label = `${endpoint.name} (${endpoint.url_host})`;
  switch (action) {
    case "events":
      if (!events.length) return back(page, "Choose at least one event, or turn the webhook off.");
      await setEndpointEvents(env.DB, id, events);
      await audit(env.DB, org.id, user.id, "webhook_changed", `${label}: ${events.join(", ")}`);
      return back(page);
    case "on":
      await enableEndpoint(env.DB, id);
      await audit(env.DB, org.id, user.id, "webhook_changed", `${label}: turned on`);
      return back(page);
    case "off":
      await disableEndpoint(env.DB, id, new Date());
      await audit(env.DB, org.id, user.id, "webhook_changed", `${label}: turned off`);
      return back(page);
    case "secret": {
      const secret = newSigningSecret();
      await setEndpointSecret(env.DB, id, await sealText(env.SESSION_SECRET, secret, "hook-secret"));
      await audit(env.DB, org.id, user.id, "webhook_changed", `${label}: new signing secret`);
      return show(endpoint.name, secret);
    }
    case "test": {
      const r = await sendTest(env, org, endpoint);
      if (r.ok) return back(`${settings}?sent=webhook#webhooks`);
      return back(page, `The test was not taken: ${r.error}${r.status ? ` (status ${r.status})` : ""}.`);
    }
    case "remove":
      await deleteEndpoint(env.DB, id);
      await audit(env.DB, org.id, user.id, "webhook_removed", label);
      return back(page);
    default:
      return back(page, "Unknown action.");
  }
}
