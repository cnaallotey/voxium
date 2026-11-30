/**
 * The Worker: OpenNext's, with a scheduled handler. Every hour it calls /api/cron, signed with a key made from
 * SESSION_SECRET, sends the digests it gets back through the optional send_email binding EMAIL, from EMAIL_FROM, and
 * then tells /api/cron which it sent, so that only those count as sent and the rest are tried again on a later run.
 * Without that binding, Slack still works and no email is sent.
 */
// @ts-ignore Built by `opennextjs-cloudflare build` before wrangler bundles this file.
import handler from "./.open-next/worker.js";
// @ts-ignore A module of the Workers runtime.
import { EmailMessage } from "cloudflare:email";

interface ExecutionContext {
  waitUntil(p: Promise<unknown>): void;
}
interface ScheduledController {
  cron: string;
}
interface Env {
  APP_URL: string;
  SESSION_SECRET: string;
  EMAIL_FROM?: string;
  EMAIL?: { send(message: unknown): Promise<void> };
}
interface Digest {
  to: string;
  subject: string;
  text: string;
  key: string;
}

async function sign(secret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("voxium-cron"));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const b64 = (s: string) => {
  let bin = "";
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b);
  return btoa(bin);
};

/** A plain text message, every header ASCII: the address was checked when it was saved, and the rest is ours. */
function mime(from: string, d: Digest): string {
  const body = b64(d.text).replace(/.{76}/g, "$&\r\n");
  return [
    `From: Voxium <${from}>`,
    `To: <${d.to}>`,
    `Subject: =?utf-8?B?${b64(d.subject)}?=`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${from.split("@")[1]}>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    body,
  ].join("\r\n");
}

async function daily(env: Env, ctx: ExecutionContext): Promise<void> {
  const signature = await sign(env.SESSION_SECRET);
  const res: Response = await handler.fetch(new Request(`${env.APP_URL}/api/cron`, { method: "POST", headers: { "x-voxium-cron": signature } }), env, ctx);
  if (!res.ok) return console.error("voxium cron failed", res.status);
  const { emails } = (await res.json()) as { emails: Digest[] };
  if (!emails.length || !env.EMAIL || !env.EMAIL_FROM) return;
  const sent: string[] = [];
  for (const d of emails) {
    try {
      await env.EMAIL.send(new EmailMessage(env.EMAIL_FROM, d.to, mime(env.EMAIL_FROM, d)));
      sent.push(d.key);
    } catch (err) {
      // Cloudflare sends only to addresses verified in Email Routing. Not claimed, so tried again on a later run.
      console.error("voxium digest not sent", (err as Error).message);
    }
  }
  if (!sent.length) return;
  const done: Response = await handler.fetch(
    new Request(`${env.APP_URL}/api/cron`, { method: "POST", headers: { "x-voxium-cron": signature, "content-type": "application/json" }, body: JSON.stringify({ sent }) }),
    env,
    ctx,
  );
  if (!done.ok) console.error("voxium could not record the digests sent", done.status);
}

export default {
  fetch: handler.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(daily(env, ctx));
  },
};

// @ts-ignore Built by `opennextjs-cloudflare build`.
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "./.open-next/worker.js";
