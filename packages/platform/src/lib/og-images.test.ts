import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OgImage } from "./seo";
import OgCard from "@/app/(marketing)/og-card/[key]/page";

const KEYS: OgImage[] = ["default", "home", "how-it-works", "agents", "pricing", "security", "docs"];

describe("the social images", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("have a file in public/og for every page that names one", () => {
    expect(KEYS.filter((k) => !existsSync(join(__dirname, "../../public/og", `${k}.png`)))).toEqual([]);
  });

  it("are drawn by a route the live site does not serve", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await expect(OgCard({ params: Promise.resolve({ key: "home" }) })).rejects.toThrow();
  });

  it("are drawn in development", async () => {
    vi.stubEnv("NODE_ENV", "development");
    await expect(OgCard({ params: Promise.resolve({ key: "home" }) })).resolves.toBeTruthy();
  });
});
