import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Env } from "./env";
import { getProject } from "./gitlab";
import { sendMail } from "./mail";
import { postSlack } from "./notify";

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));

describe("requests from the Worker", () => {
  afterEach(() => vi.unstubAllGlobals());

  // Node takes it, so no other test notices: the Workers runtime throws on it before anything is sent.
  it('never ask for redirect: "error", which the Workers runtime refuses', () => {
    const files = sources(join(__dirname, ".."));
    expect(files.length).toBeGreaterThan(100);
    expect(files.filter((f) => /redirect["']?\s*[:?].*["']error["']/.test(readFileSync(f, "utf8")))).toEqual([]);
  });

  it("take a redirect as a failure, and never follow it", async () => {
    const asked: RequestInit[] = [];
    vi.stubGlobal("fetch", async (_: unknown, init: RequestInit) => {
      asked.push(init);
      return new Response(null, { status: 302, headers: { location: "https://elsewhere.example/" } });
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const env = { RESEND_API_KEY: "k", EMAIL_FROM: "a@vx.test", APP_URL: "https://vx.test" } as unknown as Env;
    expect(await sendMail(env, { to: "b@vx.test", subject: "s", text: "t" })).toBe(false);
    expect(await postSlack(`https://hooks.slack.com/services/T0001ABCD/B0001ABCD/${"a".repeat(24)}`, "t")).toBe(false);
    await expect(getProject({ base: "https://gitlab.com", token: "t" }, 1)).rejects.toThrow("302");
    expect(asked.map((i) => i.redirect)).toEqual(["manual", "manual", "manual"]);
  });
});
