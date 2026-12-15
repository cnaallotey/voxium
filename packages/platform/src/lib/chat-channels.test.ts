import { afterEach, describe, expect, it, vi } from "vitest";
import { discordBody, isDiscordWebhook, isTeamsWebhook, teamsBody } from "./chat-channels";
import { getNotifications, notifyOrg, saveChannel, saveNotifications, slackLink, slackText, testChannel } from "./notify";
import { database } from "./test-db";

const SLACK = "https://hooks.slack.com/services/T0001ABCD/B0001ABCD/" + "abcdefghijklmnopqrstuvwx";
const DISCORD = `https://discord.com/api/webhooks/123456789012345678/${"aB3_-".repeat(13)}`;
const TEAMS = "https://prod-12.westeurope.logic.azure.com:443/workflows/0a1b2c/triggers/manual/paths/invoke?api-version=2016-06-01&sp=%2Ftriggers%2Fmanual%2Frun&sv=1.0&sig=abc-DEF_123";
const TEAMS_NEW = "https://default0a1b.22.environment.api.powerplatform.com:443/powerautomate/automations/direct/workflows/0a1b2c/triggers/manual/paths/invoke?api-version=1&sig=abc";
const EVENTS = { proposal: true, violation: true, expiring: true, contract: true };

afterEach(() => void vi.unstubAllGlobals());

describe("Teams and Discord", () => {
  it("take only addresses of their own webhooks", () => {
    expect(isDiscordWebhook(DISCORD)).toBe(true);
    for (const good of [TEAMS, TEAMS_NEW]) expect(isTeamsWebhook(good), good).toBe(true);
    for (const bad of [DISCORD.replace("https", "http"), DISCORD.replace("discord.com", "discord.com.evil.test"), DISCORD.replace("discord.com", "evil.test"), `${DISCORD}/../x`, `${DISCORD}?x=1`, SLACK]) expect(isDiscordWebhook(bad), bad).toBe(false);
    for (const bad of [
      TEAMS.replace("https", "http"), TEAMS.replace("logic.azure.com", "logic.azure.com.evil.test"), TEAMS.replace("logic.azure.com", "evillogic.azure.com"), TEAMS.replace(":443", ":8443"), TEAMS.replace("&sig=abc-DEF_123", ""),
      TEAMS.replace("https://", "https://a:b@"), "https://acme.webhook.office.com/webhookb2/x/IncomingWebhook/y/z", `${TEAMS}#x`, "https://evil.test/?https://x.logic.azure.com/workflows/a/triggers/manual/paths/invoke?sig=1", "nonsense",
    ])
      expect(isTeamsWebhook(bad), bad).toBe(false);
  });

  it("turn a message into their own format, where a name can neither link nor ping", () => {
    const name = "[click](https://evil.test) @everyone <b>";
    const text = `New in ${slackText(name)}: ${slackLink("https://vx.test/repos/1/proposals/2", "#2 a]b")}\n• next`;
    const discord = discordBody(text) as { embeds: Array<{ description: string }>; allowed_mentions: object };
    expect(discord.allowed_mentions).toEqual({ parse: [] });
    expect(discord.embeds[0].description).toContain("[\\#2 a\\]b](https://vx.test/repos/1/proposals/2)\n• next");
    expect(discord.embeds[0].description).toContain("\\[click\\]\\(https\\://evil.test\\) \\@everyone \\<b\\>");
    const card = (teamsBody(text) as any).attachments[0];
    expect(card.contentType).toBe("application/vnd.microsoft.card.adaptive");
    expect(card.content.body.map((b: { text: string }) => b.text)).toEqual(["New in [click] (https://evil.test) @everyone <b>: [#2 a)b](https://vx.test/repos/1/proposals/2)", "• next"]);
  });

  it("keep a long message within what each takes, whole lines at a time", () => {
    const text = Array.from({ length: 400 }, (_, i) => slackLink(`https://vx.test/repos/${i}`, `repository-${i}`)).join("\n");
    const d = (discordBody(text) as any).embeds[0].description as string;
    expect(d.length).toBeLessThanOrEqual(4096);
    expect(d.endsWith(")\n…")).toBe(true);
    expect(new TextEncoder().encode(JSON.stringify(teamsBody(text))).length).toBeLessThan(28 * 1024);
  });

  it("are kept sealed, share Slack's events, and each is sent what the others are", async () => {
    const { db, raw } = database();
    raw.exec("INSERT INTO orgs (id, installation_id, account_login, account_type) VALUES (1, 3, 'o', 'Organization'); INSERT INTO users (id, github_id, login) VALUES (1, 1, 'boss')");
    const env = { DB: db, SESSION_SECRET: "s" } as never;
    const got: string[] = [];
    let down = "";
    vi.stubGlobal("fetch", async (url: string) => (got.push(new URL(url).hostname), new Response(null, { status: url === down ? 500 : 204 })));
    await saveChannel(env, 1, 1, "discord", DISCORD);
    await saveChannel(env, 1, 1, "teams", TEAMS);
    expect((await getNotifications(db, 1)).channels).toEqual({ slack: null, teams: "…_123", discord: "…B3_-" });
    expect(JSON.stringify(raw.prepare("SELECT * FROM org_notifications").all())).not.toMatch(/discord\.com|azure/);
    expect(await notifyOrg(env, 1, "proposal", "hello")).toBe(true);
    expect(got.sort()).toEqual(["discord.com", "prod-12.westeurope.logic.azure.com"]);
    await saveNotifications(env, 1, 1, SLACK, { ...EVENTS, proposal: false });
    got.length = 0;
    expect(await notifyOrg(env, 1, "proposal", "hello")).toBe(false);
    // One that is down does not make the others hear it again.
    down = DISCORD;
    expect(await notifyOrg(env, 1, "violation", "hello")).toBe(true);
    expect(got).toHaveLength(3);
    expect(await testChannel(env, 1, "discord", "hello")).toBe(false);
    await saveChannel(env, 1, 1, "discord", null);
    expect((await getNotifications(db, 1)).channels.discord).toBeNull();
    expect((await getNotifications(db, 1)).slack).toBe(true);
  });
});
