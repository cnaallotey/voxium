import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BillingCard } from "./billing-card";
import type { ItemPrice } from "@/lib/chargebee";

const price = (id: string, item: string, cents: number, unit: "month" | "year"): ItemPrice => ({ id, item_id: item, price: cents, currency_code: "USD", period: 1, period_unit: unit });
const PRICES = {
  team: [price("Voxium-Team-USD-Monthly", "Voxium-Team", 5000, "month"), price("Voxium-Team-USD-Yearly", "Voxium-Team", 50000, "year")],
  org: [price("Voxium-Org-USD-Monthly", "Voxium-Org", 15000, "month")],
  developer: [price("Voxium-Developer-USD-Monthly", "Voxium-Developer", 1000, "month")],
};

describe("the plan card", () => {
  it("offers an Owner of a free organization every plan price, each posting to Voxium", () => {
    const html = renderToStaticMarkup(createElement(BillingCard, { orgId: 7, owner: true, billing: null, prices: PRICES }));
    expect(html).toContain(">Free<");
    expect(html.match(/action="\/api\/orgs\/7\/billing"/g)?.length).toBe(3);
    expect(html).toContain('value="Voxium-Team-USD-Yearly"');
    expect(html).toContain("$500 a year");
    expect(html).not.toContain("Manage billing");
  });

  it("shows a subscribed organization its plan and renewal, and the portal to its Owner only", () => {
    const billing = { org_id: 7, customer_id: "voxium-org-7", subscription_id: "s", plan: "team" as const, item_price_id: "Voxium-Team-USD-Monthly", status: "active", term_end: "2027-01-02T00:00:00.000Z", updated_at: "" };
    const owner = renderToStaticMarkup(createElement(BillingCard, { orgId: 7, owner: true, billing: billing, prices: PRICES }));
    expect(owner).toContain("Renews on");
    expect(owner).toContain("2 January 2027");
    expect(owner).toContain("Current: $50 a month");
    expect(owner).toContain("Manage billing");
    expect(owner).toContain("Includes 10 developers, then $10 a month for each one more");
    const counted = renderToStaticMarkup(createElement(BillingCard, { orgId: 7, owner: true, billing: billing, prices: PRICES, usage: { developers: 13, reviews: 120 } }));
    expect(counted).toContain("13 in the last 30 days, 10 included, 3 more charged");
    expect(counted).toContain("120 of 300 this month");
    const member = renderToStaticMarkup(createElement(BillingCard, { orgId: 7, owner: false, billing: billing, prices: PRICES }));
    expect(member).not.toContain("<form");
    expect(member).toContain("$50 a month or $500 a year");
    expect(member).toContain("Only an Owner");
  });
});
