import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { database, type Sqlite } from "./test-db";
import type { D1Database } from "./d1";
import {
  customerIdFor,
  entitlement,
  needPlan,
  orgIdOfCustomer,
  planOfSubscription,
  priceLabel,
  privateGitlabBlocked,
  privateRepoBlocked,
  resyncEnded,
  syncSubscription,
} from "./billing";
import { clearPriceCache, webhookAuthorized, type ItemPrice, type Subscription } from "./chargebee";

let db: D1Database;
let raw: Sqlite;
const ON = { CHARGEBEE_SITE: "voxium-test", CHARGEBEE_API_KEY: "test_key" };
const env = () => ({ DB: db, ...ON });

const PRICES: ItemPrice[] = [
  { id: "Voxium-Team-USD-Monthly", item_id: "Voxium-Team", price: 5000, currency_code: "USD", period: 1, period_unit: "month", status: "active" },
  { id: "Voxium-Team-USD-Yearly", item_id: "Voxium-Team", price: 50000, currency_code: "USD", period: 1, period_unit: "year", status: "active" },
  { id: "Voxium-Org-USD-Monthly", item_id: "Voxium-Org", price: 15000, currency_code: "USD", period: 1, period_unit: "month", status: "active" },
];

/** Chargebee, as far as these tests need it: the plan prices, and the subscriptions in `subs`. */
let subs: Record<string, Subscription> = {};
let calls: string[] = [];
function fakeChargebee() {
  vi.stubGlobal("fetch", async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(`${init?.method ?? "GET"} ${url.pathname}`);
    expect(url.host).toBe("voxium-test.chargebee.com");
    expect((init?.headers as Record<string, string>).authorization).toBe(`Basic ${btoa("test_key:")}`);
    if (url.pathname === "/api/v2/item_prices") {
      const item = url.searchParams.get("item_id[is]");
      return Response.json({ list: PRICES.filter((p) => p.item_id === item).map((item_price) => ({ item_price })) });
    }
    const m = /^\/api\/v2\/subscriptions\/(.+)$/.exec(url.pathname);
    if (m && subs[m[1]]) return Response.json({ subscription: subs[m[1]], customer: { id: subs[m[1]].customer_id } });
    return Response.json({ message: "not found", api_error_code: "resource_not_found" }, { status: 404 });
  });
}

const sub = (id: string, orgId: number, status: string, price = "Voxium-Team-USD-Monthly"): Subscription => ({
  id,
  customer_id: customerIdFor(orgId),
  status,
  subscription_items: [{ item_price_id: price, item_type: "plan" }],
  current_term_end: Date.parse("2027-01-02T00:00:00Z") / 1000,
});

function addOrg(id: number) {
  raw.prepare("INSERT INTO orgs (id, installation_id, account_login, account_type) VALUES (?, ?, ?, 'Organization')").run(id, 1000 + id, `acme${id}`);
}
function addRepo(id: number, orgId: number, isPrivate: boolean, status = "connected") {
  raw.prepare("INSERT INTO repos (id, org_id, github_repo_id, full_name, is_private, status) VALUES (?, ?, ?, ?, ?, ?)").run(id, orgId, 5000 + id, `acme/r${id}`, isPrivate ? 1 : 0, status);
}
const billingRow = (orgId: number) => raw.prepare("SELECT * FROM org_billing WHERE org_id = ?").all(orgId)[0] as Record<string, unknown> | undefined;

beforeEach(() => {
  ({ db, raw } = database());
  subs = {};
  calls = [];
  clearPriceCache();
  fakeChargebee();
  addOrg(1);
  addOrg(2);
});
afterEach(() => vi.unstubAllGlobals());

describe("plans from Chargebee subscriptions", () => {
  it("ties a Chargebee customer to one organization, and nothing else", () => {
    expect(customerIdFor(42)).toBe("voxium-org-42");
    expect(orgIdOfCustomer("voxium-org-42")).toBe(42);
    expect([orgIdOfCustomer("voxium-org-0"), orgIdOfCustomer("voxium-org-4x"), orgIdOfCustomer("someone"), orgIdOfCustomer(null)]).toEqual([null, null, null, null]);
  });

  it("gives a plan only while the subscription is paid for, to the end of a cancelled term", () => {
    expect(planOfSubscription(sub("s", 1, "active"), PRICES)).toBe("team");
    expect(planOfSubscription(sub("s", 1, "in_trial", "Voxium-Org-USD-Monthly"), PRICES)).toBe("org");
    expect(planOfSubscription(sub("s", 1, "non_renewing"), PRICES)).toBe("team");
    for (const status of ["cancelled", "paused", "future", "transferred"]) expect(planOfSubscription(sub("s", 1, status), PRICES)).toBeNull();
    // A price archived since is told by its item's name.
    expect(planOfSubscription(sub("s", 1, "active", "Voxium-Org-EUR-Yearly"), PRICES)).toBe("org");
    expect(planOfSubscription(sub("s", 1, "active", "Something-Else"), PRICES)).toBeNull();
    expect(priceLabel(PRICES[0])).toBe("$50 a month");
    expect(priceLabel(PRICES[1])).toBe("$500 a year");
  });

  it("brings an organization's plan in step with Chargebee, and logs the change", async () => {
    subs.sub_1 = sub("sub_1", 1, "active");
    expect(await syncSubscription(env(), "sub_1")).toEqual({ orgId: 1, plan: "team" });
    expect(billingRow(1)).toMatchObject({ customer_id: "voxium-org-1", subscription_id: "sub_1", plan: "team", status: "active", item_price_id: "Voxium-Team-USD-Monthly", term_end: "2027-01-02T00:00:00.000Z" });
    expect((await entitlement(env(), 1)).plan).toBe("team");

    subs.sub_1 = sub("sub_1", 1, "cancelled");
    expect(await syncSubscription(env(), "sub_1")).toEqual({ orgId: 1, plan: null });
    expect(billingRow(1)).toMatchObject({ plan: null, status: "cancelled" });
    const log = raw.prepare("SELECT detail FROM audit_log WHERE org_id = 1 AND action = 'billing_plan_changed' ORDER BY id").all() as Array<{ detail: string }>;
    expect(log.map((l) => l.detail)).toEqual(["Free to Team (active)", "Team to Free (cancelled)"]);
  });

  it("ignores subscriptions of no organization here, and a lapsed one beside a paid one", async () => {
    subs.other = { ...sub("other", 1, "active"), customer_id: "cus_123" };
    subs.ghost = sub("ghost", 99, "active");
    expect(await syncSubscription(env(), "other")).toBeNull();
    expect(await syncSubscription(env(), "ghost")).toBeNull();
    expect(raw.prepare("SELECT COUNT(*) AS n FROM org_billing").all()[0]).toEqual({ n: 0 });

    subs.paid = sub("paid", 2, "active", "Voxium-Org-USD-Monthly");
    subs.old = sub("old", 2, "cancelled");
    await syncSubscription(env(), "paid");
    expect(await syncSubscription(env(), "old")).toEqual({ orgId: 2, plan: "org" });
    expect(billingRow(2)).toMatchObject({ subscription_id: "paid", plan: "org" });
  });

  it("ends the plan of a subscription Chargebee no longer has, and reads ended terms again", async () => {
    subs.sub_1 = sub("sub_1", 1, "active");
    await syncSubscription(env(), "sub_1");
    delete subs.sub_1;
    expect(await syncSubscription(env(), "sub_1")).toEqual({ orgId: 1, plan: null });
    expect(billingRow(1)).toMatchObject({ plan: null, status: "deleted" });

    subs.sub_2 = sub("sub_2", 2, "active");
    await syncSubscription(env(), "sub_2");
    calls = [];
    expect(await resyncEnded(env(), new Date("2027-01-02T12:00:00Z"))).toBe(0);
    expect(await resyncEnded(env(), new Date("2027-01-04T00:00:00Z"))).toBe(1);
    expect(calls).toEqual(["GET /api/v2/subscriptions/sub_2"]);
  });

  it("accepts only the webhook's own Basic authentication", () => {
    const basic = (s: string) => `Basic ${btoa(s)}`;
    expect(webhookAuthorized(basic("cb:secret"), "cb", "secret")).toBe(true);
    expect(webhookAuthorized(basic("cb:wrong"), "cb", "secret")).toBe(false);
    expect(webhookAuthorized(basic("cb:secret"), undefined, undefined)).toBe(false);
    expect(webhookAuthorized("Basic %%%", "cb", "secret")).toBe(false);
    expect(webhookAuthorized(null, "cb", "secret")).toBe(false);
  });
});

describe("what the free plan limits", () => {
  it("limits nothing while billing is not set up", async () => {
    addRepo(1, 1, true, "active");
    addRepo(2, 1, true);
    const off = { DB: db };
    expect(await entitlement(off, 1)).toEqual({ plan: "org", enforced: false });
    expect(await privateRepoBlocked(off, 1, { id: 2, is_private: 1 })).toBe(false);
    expect(await needPlan(off, 1, "org", "Organization rule sets")).toBeNull();
  });

  it("checks one private repository free, and never stops one it checks already", async () => {
    addRepo(1, 1, true, "active");
    addRepo(2, 1, true);
    addRepo(3, 1, false);
    addRepo(4, 1, true);
    raw.prepare("INSERT INTO analyses (repo_id, kind, summary_json) VALUES (4, 'pr_check', '{}')").run();
    expect(await privateRepoBlocked(env(), 1, { id: 1, is_private: 1 })).toBe(false);
    expect(await privateRepoBlocked(env(), 1, { id: 2, is_private: 1 })).toBe(true);
    expect(await privateRepoBlocked(env(), 1, { id: 3, is_private: 0 })).toBe(false);
    // Checked before billing existed, so it keeps its checks.
    expect(await privateRepoBlocked(env(), 1, { id: 4, is_private: 1 })).toBe(false);
    expect(await privateGitlabBlocked(env(), 1, true)).toBe(true);
    expect(await privateGitlabBlocked(env(), 1, false)).toBe(false);
    // The first private repository of another organization is free.
    addRepo(5, 2, true);
    expect(await privateRepoBlocked(env(), 2, { id: 5, is_private: 1 })).toBe(false);

    subs.sub_1 = sub("sub_1", 1, "active");
    await syncSubscription(env(), "sub_1");
    expect(await privateRepoBlocked(env(), 1, { id: 2, is_private: 1 })).toBe(false);
  });

  it("says which plan a feature needs", async () => {
    expect(await needPlan(env(), 1, "team", "The advisory review")).toBe("The advisory review needs the Team plan. An Owner can subscribe on the organization's settings page.");
    subs.sub_1 = sub("sub_1", 1, "active");
    await syncSubscription(env(), "sub_1");
    expect(await needPlan(env(), 1, "team", "The advisory review")).toBeNull();
    expect(await needPlan(env(), 1, "org", "Organization rule sets")).toBe("Organization rule sets needs the Organization plan. An Owner can subscribe on the organization's settings page.");
  });
});
