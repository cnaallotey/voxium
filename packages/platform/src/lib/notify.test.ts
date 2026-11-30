import { describe, expect, it } from "vitest";
import { isoWeek } from "./digest";
import { EMAIL, isSlackWebhook, openSealed, openText, sealText, slackLink, slackText } from "./notify";

const HOOK = "https://hooks.slack.com/services/T0001ABCD/B0001ABCD/" + "abcdefghijklmnopqrstuvwx";

describe("notifications", () => {
  it("keep the webhook sealed, readable only with the same secret", async () => {
    const sealed = await sealText("s1", HOOK, "slack");
    expect(sealed).not.toContain("hooks.slack.com");
    expect(await openText("s1", sealed, "slack")).toBe(HOOK);
    expect(await openText("s2", sealed, "slack")).toBeNull();
    expect(await openText("s1", "garbage", "slack")).toBeNull();
    expect(await sealText("s1", HOOK, "slack")).not.toBe(sealed);
  });

  it("seal each kind with a key of its own, and still open what the old shared key sealed", async () => {
    // A Slack webhook cannot be opened as a GitLab token, nor the other way round.
    expect(await openText("s1", await sealText("s1", HOOK, "slack"), "gitlab")).toBeNull();
    expect(await openText("s1", await sealText("s1", "glpat-x", "gitlab"), "slack")).toBeNull();
    // Sealed before, with the one key both shared: still read, and marked to be sealed again.
    const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("voxium-notify|s1"));
    const k = await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt"]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, new TextEncoder().encode(HOOK)));
    const legacy = Buffer.concat([iv, ct]).toString("base64url");
    expect(await openSealed("s1", legacy, "slack")).toEqual({ text: HOOK, legacy: true });
    expect(await openSealed("s1", await sealText("s1", HOOK, "slack"), "slack")).toEqual({ text: HOOK, legacy: false });
    expect(await openSealed("s2", legacy, "slack")).toBeNull();
  });

  it("post only to Slack's own webhook host", () => {
    expect(isSlackWebhook(HOOK)).toBe(true);
    for (const bad of [
      "http://hooks.slack.com/services/T0001ABCD/B0001ABCD/" + "abcdefghijklmnopqrstuvwx",
      "https://hooks.slack.com.evil.test/services/T0001ABCD/B0001ABCD/" + "abcdefghijklmnopqrstuvwx",
      "https://evil.test/?https://hooks.slack.com/services/T0001ABCD/B0001ABCD/" + "abcdefghijklmnopqrstuvwx",
      `${HOOK}/../../x`,
      "https://hooks.slack.com/services/T0001ABCD/B0001ABCD/short",
      "https://169.254.169.254/latest",
    ])
      expect(isSlackWebhook(bad)).toBe(false);
  });

  it("escape names from repositories, so they cannot make links or mentions", () => {
    expect(slackText("<!channel> & <https://evil.test|click>")).toBe("&lt;!channel&gt; &amp; &lt;https://evil.test|click&gt;");
    expect(slackLink("https://vx.test/repos/1", "a|<b>")).toBe("<https://vx.test/repos/1|a¦&lt;b&gt;>");
  });

  it("number weeks as ISO does, and take only plain addresses", () => {
    expect(isoWeek(new Date("2026-11-30T08:00:00Z"))).toBe("2026-W49");
    expect(isoWeek(new Date("2027-01-01T08:00:00Z"))).toBe("2026-W53");
    expect(EMAIL.test("dana@example.com")).toBe(true);
    for (const bad of ["dana", "dana@example", "a b@example.com", "dana@example.com\r\nBcc: x@y.z", "<dana@example.com>"]) expect(EMAIL.test(bad)).toBe(false);
  });
});
