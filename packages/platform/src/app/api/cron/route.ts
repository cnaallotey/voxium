import { NextResponse, type NextRequest } from "next/server";
import { pruneContributors, resyncEnded, syncDevelopers } from "@/lib/billing";
import { CRON_HEADER, cronToken } from "@/lib/cron";
import { safeEqual } from "@/lib/crypto";
import { buildDigests, claimNotices, isDigestKey, metered, pruneNotices, sendReminders, type DigestEmail } from "@/lib/digest";
import { getEnv } from "@/lib/env";
import { pruneGitlabApprovals } from "@/lib/gitlab-store";
import { pruneBitbucketApprovals } from "@/lib/bitbucket-store";
import { sendMail } from "@/lib/mail";
import { syncTickets } from "@/lib/ticket-job";
import { retryDeliveries } from "@/lib/webhook-events";
import { raiseExpiring } from "@/lib/webhook-expiring";
import { pruneDeliveries } from "@/lib/webhook-store";

export const dynamic = "force-dynamic";

const MAX_BODY = 64 * 1024;

/**
 * The hourly run, called by the scheduled handler of worker.ts: once a day an organization's reminders of what runs
 * out, in its chat channels and to its webhooks, webhook deliveries that failed and are due again, the weekly digests still due (from Monday, UTC, until each is sent), and pruning of old notices and GitLab
 * approvals; and the sync of Jira and Linear tickets. Each run spends a bounded number of D1 queries and GitHub and
 * tracker requests; what it does not reach waits for the next run, unclaimed. A call without the signature is refused as if there were nothing here.
 *
 * With Resend, the digests are sent from here and each is claimed once Resend took it. Otherwise they come back to the
 * scheduled handler, which sends them through its email binding and then calls again with the keys of those it sent,
 * as { sent: [...] }, so that only those are claimed. Anything not claimed is built again on a later run.
 */
export async function POST(req: NextRequest) {
  const env = getEnv();
  const given = req.headers.get(CRON_HEADER) ?? "";
  if (!env.SESSION_SECRET || !safeEqual(given, await cronToken(env.SESSION_SECRET))) return new NextResponse(null, { status: 404 });
  const json = (body: object) => NextResponse.json(body, { headers: { "cache-control": "no-store" } });
  const meter = metered(env.DB);

  // The scheduled handler reporting which digests its email binding sent.
  const text = await req.text().catch(() => "");
  if (text) {
    if (text.length > MAX_BODY) return new NextResponse(null, { status: 413 });
    let sent: unknown;
    try {
      sent = (JSON.parse(text) as { sent?: unknown }).sent;
    } catch {
      return new NextResponse(null, { status: 400 });
    }
    const keys = Array.isArray(sent) ? sent.filter((k): k is string => typeof k === "string" && isDigestKey(k)).slice(0, 500) : [];
    await claimNotices(meter.db, keys);
    return json({ claimed: keys.length });
  }

  const now = new Date();
  try {
    await pruneNotices(meter.db);
    await pruneGitlabApprovals(meter.db);
    await pruneBitbucketApprovals(meter.db);
    await pruneDeliveries(meter.db, now);
  } catch (err) {
    console.error("pruning failed", (err as Error).message);
  }
  // A subscription whose term ended without a webhook saying what became of it is read again from Chargebee.
  await resyncEnded(env, now).catch((err) => console.error("billing resync failed", (err as Error).message));
  // Each paying organization's developers beyond its plan, sent to Chargebee once a day; and people not seen for 60 days forgotten.
  await syncDevelopers(env, now).catch((err) => console.error("developer sync failed", (err as Error).message));
  await pruneContributors(env.DB, now).catch((err) => console.error("contributor pruning failed", (err as Error).message));
  const reminders = await sendReminders(env, now, meter).catch((err) => {
    console.error("reminders failed", (err as Error).message);
    return 0;
  });
  // Webhook deliveries due again before new ones are raised, which are sent at once.
  await retryDeliveries({ ...env, DB: meter.db }, now).catch((err) => console.error("webhook retries failed", (err as Error).message));
  await raiseExpiring(env, now, meter).catch((err) => console.error("expiring events failed", (err as Error).message));
  const emails: DigestEmail[] = await buildDigests(env, now, meter).catch((err) => {
    console.error("digests failed", (err as Error).message);
    return [];
  });
  // Jira and Linear tickets: comment as debt is paid down, resolve what is done, and make those asked for. Last, and
  // within its own few requests, so it never holds up the reminders or digests.
  const tickets = await syncTickets({ ...env, DB: meter.db }, now).catch((err) => {
    console.error("ticket sync failed", (err as Error).message);
    return null;
  });
  if (env.RESEND_API_KEY && emails.length) {
    const sent: string[] = [];
    for (const e of emails) if (await sendMail(env, { to: e.to, subject: e.subject, text: e.text })) sent.push(e.key);
    try {
      await claimNotices(meter.db, sent);
    } catch (err) {
      // Sent but not claimed: sent again on a later run, which is better than not at all.
      console.error("digests sent but not recorded", (err as Error).message);
    }
    return json({ reminders, tickets, emails: [], sent: sent.length, failed: emails.length - sent.length });
  }
  return json({ reminders, tickets, emails });
}
