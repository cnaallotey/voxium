import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { asCommitted, commentPayload, hookSignatureMatches, isAccessToken, isRepoSlug, isWorkspaceSlug, nextPath, parseEvent, parseGitDiff, statusKey, statusPayload } from "./bitbucket";
import { renderSummary } from "./comments";
import type { PrCheckOutcome } from "./analysis";

const sign = (secret: string, body: string) => `sha256=${crypto.createHmac("sha256", secret).update(body).digest("hex")}`;
const HEAD = "0123456789ab";
const prPayload = (over: object = {}) => ({
  repository: { uuid: "{repo-1}", full_name: "ws/app" },
  pullrequest: {
    id: 7,
    source: { commit: { hash: HEAD }, repository: { uuid: "{repo-1}" }, branch: { name: "feature" } },
    destination: { branch: { name: "main" }, commit: { hash: "fedcba987654" } },
    ...over,
  },
});

describe("bitbucket webhook verification", () => {
  const body = JSON.stringify(prPayload());
  it("takes a delivery signed with the repository's secret", async () => {
    expect(await hookSignatureMatches("s3cret", body, sign("s3cret", body))).toBe(true);
  });
  it("refuses a missing, malformed, foreign or stale signature", async () => {
    expect(await hookSignatureMatches("s3cret", body, null)).toBe(false);
    expect(await hookSignatureMatches("s3cret", body, "")).toBe(false);
    expect(await hookSignatureMatches("s3cret", body, sign("s3cret", body).replace("sha256=", "sha1="))).toBe(false);
    expect(await hookSignatureMatches("s3cret", body, sign("other", body))).toBe(false);
    // The same signature over a body that was changed on the way.
    expect(await hookSignatureMatches("s3cret", body.replace("feature", "featurf"), sign("s3cret", body))).toBe(false);
    expect(await hookSignatureMatches("s3cret", body, `sha256=${"0".repeat(300)}`)).toBe(false);
    expect(await hookSignatureMatches("", body, sign("", body))).toBe(false);
  });
});

describe("bitbucket event parsing", () => {
  it("reads a pull request opened or pushed to", () => {
    expect(parseEvent("pullrequest:created", prPayload())).toEqual({ kind: "pr", action: "created", repoUuid: "{repo-1}", prId: 7, head: HEAD, target: "main", fromFork: false });
    expect(parseEvent("pullrequest:updated", prPayload())).toMatchObject({ kind: "pr", action: "updated" });
  });
  it("tells a pull request from a fork", () => {
    const p = prPayload({ source: { commit: { hash: HEAD }, repository: { uuid: "{fork}" } } });
    expect(parseEvent("pullrequest:created", p)).toMatchObject({ kind: "pr", fromFork: true });
  });
  it("reads approvals and their withdrawal, with who gave them", () => {
    const approval = { ...prPayload(), approval: { user: { uuid: "{u-2}", nickname: "lee", display_name: "Lee", type: "user" } } };
    expect(parseEvent("pullrequest:approved", approval)).toEqual({ kind: "approval", approved: true, repoUuid: "{repo-1}", prId: 7, head: HEAD, user: { uuid: "{u-2}", name: "lee", type: "user" } });
    expect(parseEvent("pullrequest:unapproved", approval)).toMatchObject({ kind: "approval", approved: false });
    expect(parseEvent("pullrequest:approved", { ...prPayload(), approval: { user: { uuid: "{app}", type: "app_user" } } })).toMatchObject({ user: { name: "{app}", type: "app_user" } });
  });
  it("reads which branches a push moved, and not tags or branches it deleted", () => {
    const change = (type: string, name: unknown) => ({ new: { type, name } });
    const push = (changes: unknown) => parseEvent("repo:push", { repository: { uuid: "{repo-1}" }, push: { changes } });
    expect(push([change("branch", "main"), change("tag", "v1"), { new: null }, change("branch", "x")])).toEqual({ kind: "push", repoUuid: "{repo-1}", branches: ["main", "x"] });
    for (const bad of [[], [{ new: null }], [change("tag", "main")], [change("branch", 7)], [null], "main", undefined]) expect(push(bad)).toEqual({ kind: "ignored" });
  });
  it("ignores other events and anything malformed", () => {
    for (const [key, payload] of [
      ["repo:push", prPayload()],
      ["pullrequest:fulfilled", prPayload()],
      [null, prPayload()],
      ["pullrequest:created", null],
      ["pullrequest:created", "text"],
      ["pullrequest:created", { ...prPayload(), repository: {} }],
      ["pullrequest:created", prPayload({ id: "7" })],
      ["pullrequest:created", prPayload({ id: -1 })],
      ["pullrequest:created", prPayload({ source: { commit: { hash: "not a hash" } } })],
      ["pullrequest:created", prPayload({ destination: { branch: {} } })],
      ["pullrequest:approved", prPayload()],
    ] as const) {
      expect(parseEvent(key, payload)).toEqual({ kind: "ignored" });
    }
  });
});

describe("bitbucket status and comment payloads", () => {
  it("maps Voxium's states onto Bitbucket's build states, with a link and short texts", () => {
    const base = { key: "voxium-rules", name: "voxium/rules", description: "No new violations.", url: "https://vx.test/bitbucket/1" };
    expect(statusPayload({ ...base, state: "success" })).toEqual({ ...base, state: "SUCCESSFUL" });
    expect(statusPayload({ ...base, state: "failed" }).state).toBe("FAILED");
    expect(statusPayload({ ...base, state: "running" }).state).toBe("INPROGRESS");
    expect(statusPayload({ ...base, state: "pending" }).state).toBe("INPROGRESS");
    expect(statusPayload({ ...base, state: "failed", description: "x".repeat(400) }).description).toHaveLength(255);
  });
  it("keys a status by its target branch, so each check replaces the last one", () => {
    expect(statusKey("main", "main")).toBe("voxium-rules");
    expect(statusKey("release/1.x", "main")).toBe(statusKey("release/1.x", "main"));
    expect(statusKey("release/1.x", "main")).not.toBe(statusKey("release/2.x", "main"));
    expect(statusKey("a".repeat(500), "main").length).toBeLessThanOrEqual(40);
  });
  it("sends a comment as raw markdown, cut to Bitbucket's size", () => {
    expect(commentPayload("### Voxium")).toEqual({ content: { raw: "### Voxium" } });
    expect(commentPayload("x".repeat(40_000)).content.raw.length).toBeLessThan(31_000);
  });
  it("links violations to Bitbucket's source view with its line anchors, and asks a repository admin to approve", () => {
    const outcome = {
      state: "failure",
      description: "1 new violation.",
      newViolations: [{ ruleId: "L1", file: "src/data/repo.ts", line: 3, message: "Upward import.", rationale: "UI on top.", fix: "Move it.", severity: "block" }],
      baselineCount: 0,
      uncheckedCount: 0,
      protectedChanges: ["voxium/architecture.json"],
      approvedBy: null,
      expiring: [],
    } as unknown as PrCheckOutcome;
    const body = renderSummary({ fullName: "ws/app", headSha: "abcdef1234", outcome, ruleChanges: ["A rule changes."], pageUrl: null, bitbucket: { web: "https://bitbucket.org/ws/app" } });
    expect(body).toContain("(https://bitbucket.org/ws/app/src/abcdef1234/src/data/repo.ts#lines-3)");
    expect(body).toContain("Admin permission on the repository");
    expect(body).not.toContain("github.com");
  });
});

describe("bitbucket names and archive contents", () => {
  it("takes only names Bitbucket could have", () => {
    expect(isWorkspaceSlug("my-team_1")).toBe(true);
    expect(isWorkspaceSlug("../x")).toBe(false);
    expect(isRepoSlug("app.web")).toBe(true);
    expect(isRepoSlug("..")).toBe(false);
    expect(isRepoSlug("a/b")).toBe(false);
    expect(isAccessToken("ATCTT3xFfGN0" + "a".repeat(40))).toBe(true);
    expect(isAccessToken("short")).toBe(false);
    expect(isAccessToken("has space " + "a".repeat(30))).toBe(false);
  });
  it("follows next pages only on Bitbucket's API", () => {
    expect(nextPath("https://api.bitbucket.org/2.0/repositories/ws/app/src/abc/?page=2")).toBe("/repositories/ws/app/src/abc/?page=2");
    expect(nextPath("https://evil.example/2.0/repositories/x")).toBeNull();
    expect(nextPath("http://api.bitbucket.org/2.0/x")).toBeNull();
    expect(nextPath("not a url")).toBeNull();
  });
  it("keeps an archive's file only when it is the committed size, undoing added carriage returns", () => {
    const sizes = new Map([
      ["a.ts", 6],
      ["b.ts", 6],
      ["c.ts", 10],
      ["d.ts", -1],
    ]);
    const files = { "a.ts": "x = 1\n", "b.ts": "x = 1\r\n", "c.ts": "$Format:%H$", "d.ts": "link", "e.ts": "not listed" };
    expect(asCommitted(files, sizes)).toEqual({ "a.ts": "x = 1\n", "b.ts": "x = 1\n" });
  });
});

describe("a pull request's diff", () => {
  it("is split into files, named after the change and read from quoted names too", () => {
    const text = [
      "diff --git a/src/a.ts b/src/a.ts", "index 1..2 100644", "--- a/src/a.ts", "+++ b/src/a.ts", "@@ -1 +1 @@", "-old", "+new",
      "diff --git a/gone.ts b/gone.ts", "deleted file mode 100644", "--- a/gone.ts", "+++ /dev/null", "@@ -1 +0,0 @@", "-x",
      'diff --git "a/caf\\303\\251.ts" "b/caf\\303\\251.ts"', '--- "a/caf\\303\\251.ts"', '+++ "b/caf\\303\\251.ts"', "@@ -1 +1 @@", "-1", "+2",
      "diff --git a/logo.png b/logo.png", "Binary files a/logo.png and b/logo.png differ", "",
    ].join("\n");
    expect(parseGitDiff(text)).toEqual([
      { filename: "src/a.ts", patch: "@@ -1 +1 @@\n-old\n+new" },
      { filename: "gone.ts", patch: "@@ -1 +0,0 @@\n-x" },
      { filename: "caf\u00e9.ts", patch: "@@ -1 +1 @@\n-1\n+2" },
    ]);
  });
  it("cannot be given another file by a line of code that looks like a header", () => {
    const text = "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -0,0 +1,3 @@\n+x\n+diff --git a/b.ts b/b.ts\n+y\rdiff --git a/c.ts b/c.ts\n";
    expect(parseGitDiff(text).map((f) => f.filename)).toEqual(["a.ts"]);
    expect(parseGitDiff("")).toEqual([]);
  });
});
