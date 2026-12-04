import { createHash, createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ringlineBootstrap, ringlineSignature, RINGLINE_PUBLIC_KEY } from "./ringline";

describe("Ringline", () => {
  it("signs a user id the way Ringline's docs do", async () => {
    const secret = "sk_test_example_only";
    const key = createHash("sha256").update(secret).digest("hex");
    const expected = createHmac("sha256", key).update("42").digest("hex");
    expect(await ringlineSignature(secret, "42")).toBe(expected);
  });

  it("starts anonymous, with the public key only", () => {
    const js = ringlineBootstrap(null);
    expect(js).toContain(RINGLINE_PUBLIC_KEY);
    expect(js).not.toContain("Ringline.identify(");
    expect(js).not.toContain("sk_");
  });

  it("names a signed-in person without letting their name end the script", () => {
    const js = ringlineBootstrap({ id: "7", name: "</script><script>alert(1)</script>", signature: "abc" });
    expect(js).toContain('Ringline.identify("7"');
    expect(js).not.toContain("</script>");
    expect(js).not.toContain("<script>");
  });

  it("forgets the person when they sign out", () => {
    expect(ringlineBootstrap(null)).toContain("/api/auth/logout");
  });
});
