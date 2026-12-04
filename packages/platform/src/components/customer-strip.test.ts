import { existsSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CUSTOMERS, CustomerStrip } from "./customer-strip";

describe("the teams named on the home page", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("each have a logo file in public/", () => {
    const missing = CUSTOMERS.filter((c) => !existsSync(join(__dirname, "../../public", c.logo))).map((c) => c.name);
    expect(missing).toEqual([]);
  });

  it("never show the made-up sample logos in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    const html = renderToStaticMarkup(createElement(CustomerStrip));
    expect(html).not.toContain("Sample logos");
    expect(html).not.toContain("Fernbank");
    if (CUSTOMERS.length === 0) expect(html).toContain("Your team could be the first logo here.");
  });
});
