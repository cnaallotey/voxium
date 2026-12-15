/**
 * The chat channels beside Slack: Microsoft Teams and Discord, through the incoming webhooks of each. Messages are
 * written once, in Slack's format (slackText and slackLink in notify.ts), and turned into the others' here: in that
 * format every < and > of a name is escaped, so what is between a bare < and > is always a link Voxium made.
 */

export type ChatKind = "slack" | "teams" | "discord";
export const CHAT_NAMES: Record<ChatKind, string> = { slack: "Slack", teams: "Microsoft Teams", discord: "Discord" };

const DISCORD_URL = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\/\d{15,22}\/[A-Za-z0-9_-]{50,100}$/;

export const isDiscordWebhook = (url: string) => DISCORD_URL.test(url);

/**
 * A Teams webhook made with the Workflows app, which is a Power Automate flow: on logic.azure.com or on
 * api.powerplatform.com, ending in /paths/invoke, with the key in its sig parameter. The connectors that came before,
 * on webhook.office.com, were turned off by Microsoft in May 2026.
 */
export function isTeamsWebhook(input: string): boolean {
  if (input.length > 1000 || /[\s\p{C}#]/u.test(input)) return false;
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  return /^[a-z0-9.-]+\.(logic\.azure\.com|api\.powerplatform\.com)$/.test(url.hostname) && /\/workflows\/[^/]+\/triggers\/[^/]+\/paths\/invoke$/.test(url.pathname) && !!url.searchParams.get("sig");
}

type Part = string | { url: string; label: string };

const unescape = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** A message in Slack's format as its plain text and its links. */
export function partsOf(slack: string): Part[] {
  const out: Part[] = [];
  let at = 0;
  for (const m of slack.matchAll(/<([^<>|]+)\|([^<>]*)>/g)) {
    if (m.index > at) out.push(unescape(slack.slice(at, m.index)));
    out.push({ url: m[1], label: unescape(m[2]) });
    at = m.index + m[0].length;
  }
  if (at < slack.length) out.push(unescape(slack.slice(at)));
  return out;
}

/** The lines of a message that fit in max characters once rendered. A link is never cut in two. */
function fitting(slack: string, max: number, render: (parts: Part[]) => string): string[] {
  const out: string[] = [];
  let size = 0;
  for (const line of slack.split("\n")) {
    const text = render(partsOf(line));
    size += text.length + 1;
    if (size > max) return [...out, "…"];
    out.push(text);
  }
  return out;
}

const url = (s: string) => s.replace(/[()<>\s]/g, encodeURIComponent);

/** Discord: an embed, whose text has every Markdown character of a name escaped. allowed_mentions lets nothing ping. */
export function discordBody(slack: string): object {
  const text = (s: string) => s.replace(/[\\`*_~|>#[\]()<@:-]/g, "\\$&");
  const lines = fitting(slack, 4000, (parts) => parts.map((p) => (typeof p === "string" ? text(p) : `[${text(p.label)}](${url(p.url)})`)).join(""));
  return { embeds: [{ description: lines.join("\n") }], allowed_mentions: { parse: [] } };
}

/**
 * Teams: an Adaptive Card with a text block a line. Its Markdown has no documented escape, so a name is kept from
 * making a link by parting the "](" of one, and the brackets in a link's own label become round.
 */
export function teamsBody(slack: string): object {
  const text = (s: string) => s.replace(/\]\(/g, "] (");
  const label = (s: string) => s.replace(/\[/g, "(").replace(/\]/g, ")");
  const lines = fitting(slack, 8000, (parts) => parts.map((p) => (typeof p === "string" ? text(p) : `[${label(p.label)}](${url(p.url)})`)).join(""));
  return {
    type: "message",
    attachments: [
      {
        contentType: "application/vnd.microsoft.card.adaptive",
        contentUrl: null,
        content: {
          $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
          type: "AdaptiveCard",
          version: "1.2",
          body: lines.map((t) => ({ type: "TextBlock", text: t, wrap: true, spacing: "small" })),
        },
      },
    ],
  };
}
