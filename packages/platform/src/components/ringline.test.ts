import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const env: { RINGLINE_SECRET_KEY?: string } = {};
const user = { id: 42, login: "ama", name: "Ama Mensah" };
let signedIn = false;
vi.mock("@/lib/env", () => ({ getEnv: () => env }));
vi.mock("@/lib/auth", () => ({ currentUser: async () => (signedIn ? user : null) }));
vi.mock("next/script", () => ({ default: (p: object) => p }));

const { Ringline } = await import("./ringline");

/** The two <Script> elements Ringline renders: the inline bootstrap and the loader. */
async function scripts() {
  const out = (await Ringline()) as ReactElement<{ children: ReactNode[] }> | null;
  if (!out) return null;
  const kids = (out.props.children as ReactNode[]).filter(isValidElement) as ReactElement<{ id?: string; src?: string; children?: string }>[];
  return { inline: kids.find((k) => k.props.id === "ringline")?.props.children ?? "", src: kids.find((k) => k.props.src)?.props.src };
}

describe("the Ringline loader", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    signedIn = false;
    delete env.RINGLINE_SECRET_KEY;
  });

  it("loads nothing in development", async () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(await scripts()).toBeNull();
  });

  it("loads Ringline in production, anonymously without the secret key", async () => {
    vi.stubEnv("NODE_ENV", "production");
    signedIn = true;
    const s = await scripts();
    expect(s?.src).toBe("https://ringline.clientra.tech/ringline.js");
    expect(s?.inline).toContain("Ringline.init(");
    expect(s?.inline).not.toContain("Ringline.identify(");
  });

  it("names a signed-in person when the secret key is set, and never puts the key in the page", async () => {
    vi.stubEnv("NODE_ENV", "production");
    env.RINGLINE_SECRET_KEY = "sk_test_example_only";
    signedIn = true;
    const s = await scripts();
    expect(s?.inline).toContain('Ringline.identify("42", {"name":"Ama Mensah"}');
    expect(s?.inline).not.toContain("sk_test_example_only");
  });
});
