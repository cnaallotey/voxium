import { discordBody, isDiscordWebhook, isTeamsWebhook, teamsBody, type ChatKind } from "./chat-channels";
import { b64urlDecode, b64urlEncode } from "./crypto";
import type { D1Database } from "./d1";
import type { Env } from "./env";

/**
 * Notifications to an organization's Slack, Microsoft Teams and Discord, through incoming webhooks an Owner set. A
 * webhook's address lets anyone post to that channel, so it is kept encrypted, only ever shown by its last characters,
 * and only an address of the channel's own webhook host is accepted, so the server never posts anywhere else. Sending
 * never throws and never holds up what it is about: a failure is logged. (What an organization's own programs are told
 * goes through webhook-events.ts.)
 */

export type NotifyEvent = "proposal" | "violation" | "expiring" | "contract";

export interface OrgNotifications {
  slack: boolean;
  hint: string | null;
  /** The last characters of each channel's webhook, or null when it has none. */
  channels: Record<ChatKind, string | null>;
  events: Record<NotifyEvent, boolean>;
}

const SLACK_URL = /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9]{6,20}\/[A-Za-z0-9]{6,20}\/[A-Za-z0-9]{16,48}$/;
const SEND_TIMEOUT_MS = 5000;

export const isSlackWebhook = (url: string) => SLACK_URL.test(url);

/**
 * What a sealed value is. Each kind has a key of its own, made from SESSION_SECRET with its own label, so a value of one
 * kind can never be opened as another. Values sealed before had one key for both, under "voxium-notify|": they are still
 * opened with it, and sealed again with their own key when next written.
 */
export type SealKind = "slack" | "gitlab" | "bitbucket" | "bitbucket-hook" | "jira" | "linear" | "teams" | "discord" | "hook-url" | "hook-secret" | "oidc" | "ask";
const LABEL: Record<SealKind, string> = {
  slack: "voxium-slack-webhook|",
  gitlab: "voxium-gitlab-token|",
  bitbucket: "voxium-bitbucket-token|",
  "bitbucket-hook": "voxium-bitbucket-hook-secret|",
  jira: "voxium-jira-token|",
  linear: "voxium-linear-key|",
  teams: "voxium-teams-webhook|",
  discord: "voxium-discord-webhook|",
  "hook-url": "voxium-endpoint-url|",
  "hook-secret": "voxium-endpoint-secret|",
  oidc: "voxium-oidc-client-secret|",
  ask: "voxium-ask-answer|",
};
const LEGACY_LABEL = "voxium-notify|";

async function key(label: string, secret: string): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${label}${secret}`));
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function sealText(secret: string, text: string, kind: SealKind): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(LABEL[kind], secret), new TextEncoder().encode(text)));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return b64urlEncode(out);
}

async function openWith(label: string, secret: string, sealed: string): Promise<string | null> {
  try {
    const bytes = b64urlDecode(sealed);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, await key(label, secret), bytes.slice(12));
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

/** A sealed value, and whether it was sealed with the old shared key, so it should be sealed again. Null when it cannot be opened. */
export async function openSealed(secret: string, sealed: string, kind: SealKind): Promise<{ text: string; legacy: boolean } | null> {
  const text = await openWith(LABEL[kind], secret, sealed);
  if (text !== null) return { text, legacy: false };
  const old = await openWith(LEGACY_LABEL, secret, sealed);
  return old !== null ? { text: old, legacy: true } : null;
}

export async function openText(secret: string, sealed: string, kind: SealKind): Promise<string | null> {
  return (await openSealed(secret, sealed, kind))?.text ?? null;
}

interface Row {
  slack_url_enc: string | null;
  slack_hint: string | null;
  teams_url_enc?: string | null;
  teams_hint?: string | null;
  discord_url_enc?: string | null;
  discord_hint?: string | null;
  on_proposal: number;
  on_contract?: number;
  on_violation: number;
  on_expiring: number;
}

export async function getNotifications(db: D1Database, orgId: number): Promise<OrgNotifications> {
  const row = await db.prepare("SELECT * FROM org_notifications WHERE org_id = ?").bind(orgId).first<Row>();
  return {
    slack: !!row?.slack_url_enc,
    hint: row?.slack_hint ?? null,
    channels: {
      slack: row?.slack_url_enc ? (row.slack_hint ?? "") : null,
      teams: row?.teams_url_enc ? (row.teams_hint ?? "") : null,
      discord: row?.discord_url_enc ? (row.discord_hint ?? "") : null,
    },
    events: { proposal: (row?.on_proposal ?? 1) === 1, violation: (row?.on_violation ?? 1) === 1, expiring: (row?.on_expiring ?? 1) === 1, contract: (row?.on_contract ?? 1) === 1 },
  };
}

/** Set or clear Slack's webhook (url null clears it, undefined keeps it) and the events it gets. */
export async function saveNotifications(env: Env, orgId: number, userId: number, url: string | null | undefined, events: Record<NotifyEvent, boolean>): Promise<void> {
  const sealed = url ? await sealText(env.SESSION_SECRET, url, "slack") : null;
  const hint = url ? `…${url.slice(-4)}` : null;
  await env.DB.prepare(
    `INSERT INTO org_notifications (org_id, slack_url_enc, slack_hint, on_proposal, on_violation, on_expiring, on_contract, updated_by, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT (org_id) DO UPDATE SET
       slack_url_enc = CASE WHEN ? THEN excluded.slack_url_enc ELSE org_notifications.slack_url_enc END,
       slack_hint = CASE WHEN ? THEN excluded.slack_hint ELSE org_notifications.slack_hint END,
       on_proposal = excluded.on_proposal, on_violation = excluded.on_violation, on_expiring = excluded.on_expiring, on_contract = excluded.on_contract,
       updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  )
    .bind(orgId, sealed, hint, +events.proposal, +events.violation, +events.expiring, +events.contract, userId, url !== undefined ? 1 : 0, url !== undefined ? 1 : 0)
    .run();
}

/** Set or clear the webhook of Teams or Discord. The events are those saveNotifications keeps for every channel. */
export async function saveChannel(env: Env, orgId: number, userId: number, kind: "teams" | "discord", url: string | null): Promise<void> {
  const sealed = url ? await sealText(env.SESSION_SECRET, url, kind) : null;
  await env.DB.prepare(
    `INSERT INTO org_notifications (org_id, ${kind}_url_enc, ${kind}_hint, updated_by) VALUES (?, ?, ?, ?)
     ON CONFLICT (org_id) DO UPDATE SET ${kind}_url_enc = excluded.${kind}_url_enc, ${kind}_hint = excluded.${kind}_hint, updated_by = excluded.updated_by, updated_at = datetime('now')`,
  )
    .bind(orgId, sealed, url ? `…${url.slice(-4)}` : null, userId)
    .run();
}

/** Text for Slack: its control characters escaped, so names from a repository cannot make links or mentions. */
export const slackText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** A link for Slack, to a page of this Voxium only. */
export const slackLink = (url: string, label: string) => `<${url.replace(/[<>|]/g, "")}|${slackText(label).replace(/\|/g, "¦")}>`;

const CHANNEL: Record<ChatKind, { takes: (url: string) => boolean; body: (text: string) => object }> = {
  slack: { takes: isSlackWebhook, body: (text) => ({ text, unfurl_links: false, unfurl_media: false }) },
  teams: { takes: isTeamsWebhook, body: teamsBody },
  discord: { takes: isDiscordWebhook, body: discordBody },
};

export const isChatWebhook = (kind: ChatKind, url: string) => CHANNEL[kind].takes(url);

/** Post a message, in Slack's format, to a channel's webhook in its own. True when it was taken. */
export async function postChat(kind: ChatKind, url: string, text: string): Promise<boolean> {
  if (!CHANNEL[kind].takes(url)) return false;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(CHANNEL[kind].body(text)),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      redirect: "manual",
    });
    return res.ok;
  } catch (err) {
    console.error(`${kind} notification failed`, (err as Error).message);
    return false;
  }
}

export const postSlack = (url: string, text: string) => postChat("slack", url, text);

/** Send to the channels of an organization that `kinds` names and it has. True when at least one took the message. */
async function sendTo(env: Env, orgId: number, row: Row, kinds: readonly ChatKind[], text: string): Promise<boolean> {
  const sent = await Promise.all(
    kinds.map(async (kind) => {
      const sealed = row[`${kind}_url_enc`];
      const opened = sealed ? await openSealed(env.SESSION_SECRET, sealed, kind) : null;
      if (!opened) return false;
      if (opened.legacy && kind === "slack") {
        // Sealed with the key GitLab tokens shared before: sealed again with Slack's own, unless it was changed meanwhile.
        await env.DB.prepare("UPDATE org_notifications SET slack_url_enc = ? WHERE org_id = ? AND slack_url_enc = ?")
          .bind(await sealText(env.SESSION_SECRET, opened.text, "slack"), orgId, sealed)
          .run()
          .catch(() => {});
      }
      return postChat(kind, opened.text, text);
    }),
  );
  return sent.includes(true);
}

/**
 * Tell an organization's Slack, Teams and Discord about an event, those it has, if it wants that event. The text is in
 * Slack's format (slackText, slackLink). True when at least one took it. Never throws.
 */
export async function notifyOrg(env: Env, orgId: number, event: NotifyEvent, text: string): Promise<boolean> {
  try {
    const row = await env.DB.prepare("SELECT * FROM org_notifications WHERE org_id = ?").bind(orgId).first<Row>();
    if (!row) return false;
    if ((event === "proposal" && !row.on_proposal) || (event === "violation" && !row.on_violation) || (event === "expiring" && !row.on_expiring) || (event === "contract" && row.on_contract === 0)) return false;
    return await sendTo(env, orgId, row, ["slack", "teams", "discord"], text);
  } catch (err) {
    console.error("notification failed", (err as Error).message);
    return false;
  }
}

/** A test message to one channel, whatever events are on. */
export async function testChannel(env: Env, orgId: number, kind: ChatKind, text: string): Promise<boolean> {
  const row = await env.DB.prepare("SELECT * FROM org_notifications WHERE org_id = ?").bind(orgId).first<Row>();
  return !!row && sendTo(env, orgId, row, [kind], text);
}

/** Claim a reminder, so that each is sent once. False when it was sent already. */
export async function claimNotice(db: D1Database, key: string): Promise<boolean> {
  const row = await db.prepare("INSERT INTO notify_sent (key) VALUES (?) ON CONFLICT (key) DO NOTHING RETURNING key").bind(key.slice(0, 500)).first();
  return row !== null;
}

/** Each person's address for the weekly digest. */
export const EMAIL = /^[^\s@<>()",;:]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

/**
 * The digest goes only to the account's own address once it is verified, never to one typed in for it: anyone could
 * otherwise have a private repository's findings mailed to someone else. Null without a verified address.
 */
export async function verifiedEmail(db: D1Database, userId: number): Promise<string | null> {
  const row = await db.prepare("SELECT email, email_verified FROM users WHERE id = ?").bind(userId).first<{ email: string | null; email_verified: number | null }>();
  return row?.email && row.email_verified === 1 ? row.email : null;
}

/** Whether the person asked for the digest, and where it goes: the account's verified address, as the digest sends to it. */
export async function getDigestEmail(db: D1Database, userId: number): Promise<{ email: string; weekly: boolean } | null> {
  const row = await db
    .prepare("SELECT CASE WHEN u.email_verified = 1 AND u.email IS NOT NULL THEN u.email ELSE n.email END AS email, n.weekly FROM notify_emails n JOIN users u ON u.id = n.user_id WHERE n.user_id = ?")
    .bind(userId)
    .first<{ email: string; weekly: number }>();
  return row ? { email: row.email, weekly: row.weekly === 1 } : null;
}

export async function setDigestEmail(db: D1Database, userId: number, email: string | null): Promise<void> {
  if (email === null) await db.prepare("DELETE FROM notify_emails WHERE user_id = ?").bind(userId).run();
  else
    await db
      .prepare("INSERT INTO notify_emails (user_id, email, weekly) VALUES (?, ?, 1) ON CONFLICT (user_id) DO UPDATE SET email = excluded.email, weekly = 1, updated_at = datetime('now')")
      .bind(userId, email)
      .run();
}
