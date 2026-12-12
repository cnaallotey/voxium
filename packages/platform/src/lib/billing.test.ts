import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { database, type Sqlite } from "./test-db";
import type { D1Database } from "./d1";
import {
  activeDevelopers,
  customerIdFor,
  entitlement,
  developersHeadsUp,
  noteContributor,
  ownerEmails,
  reviewsHeadsUp,
  planAllowanceText,
  pruneContributors,
  reviewAllowance,
  syncDevelopers,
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
const MAIL = { APP_URL: "https://voxium.example", RESEND_API_KEY: "re_test", EMAIL_FROM: "noreply@voxium.example" };
const env = () => ({ DB: db, ...ON, ...MAIL });

const PRICES: ItemPrice[] = [
  { id: "Voxium-Team-USD-Monthly", item_id: "Voxium-Team", price: 5000, currency_code: "USD", period: 1, period_unit: "month", status: "active" },
  { id: "Voxium-Team-USD-Yearly", item_id: "Voxium-Team", price: 50000, currency_code: "USD", period: 1, period_unit: "year", status: "active" },
  { id: "Voxium-Org-USD-Monthly", item_id: "Voxium-Org", price: 15000, currency_code: "USD", period: 1, period_unit: "month", status: "active" },
  { id: "Voxium-Developer-USD-Monthly", item_id: "Voxium-Developer", price: 1000, currency_code: "USD", period: 1, period_unit: "month", status: "active" },
  { id: "Voxium-Developer-USD-Yearly", item_id: "Voxium-Developer", price: 10000, currency_code: "USD", period: 1, period_unit: "year", status: "active" },
];

/** Chargebee, as far as these tests need it: the plan prices, and the subscriptions in `subs`. */
let subs: Record<string, Subscription> = {};
let calls: string[] = [];
let posted: Array<Record<string, string>> = [];
let mails: Array<{ to: string[]; subject: string; text: string }> = [];
let mailFails = false;
function fakeChargebee() {
  vi.stubGlobal("fetch", async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.host === "api.resend.com") {
      if (mailFails) return new Response("no", { status: 500 });
      mails.push(JSON.parse(String(init?.body)));
      return Response.json({ id: "m" });
    }
    calls.push(`${init?.method ?? "GET"} ${url.pathname}`);
    expect(url.host).toBe("voxium-test.chargebee.com");
    expect((init?.headers as Record<string, string>).authorization).toBe(`Basic ${btoa("test_key:")}`);
    if (url.pathname === "/api/v2/item_prices") {
      const item = url.searchParams.get("item_id[is]");
      return Response.json({ list: PRICES.filter((p) => p.item_id === item).map((item_price) => ({ item_price })) });
    }
    const u = /^\/api\/v2\/subscriptions\/(.+)\/update_for_items$/.exec(url.pathname);
    if (u && subs[u[1]]) {
      posted.push(Object.fromEntries(new URLSearchParams(String(init?.body))));
      return Response.json({ subscription: subs[u[1]] });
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
  posted = [];
  mails = [];
  mailFails = false;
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

describe("developers and AI reviews", () => {
  const at = (iso: string) => new Date(iso);

  it("counts people who opened a checked pull request in the last 30 days, never bots, and forgets them after 60", async () => {
    await noteContributor(db, 1, "github:1", false, at("2026-11-01T00:00:00Z"));
    await noteContributor(db, 1, "github:2", false, at("2026-11-20T00:00:00Z"));
    await noteContributor(db, 1, "github:3", true, at("2026-11-20T00:00:00Z"));
    await noteContributor(db, 1, "gitlab:gitlab.com:2", false, at("2026-11-21T00:00:00Z"));
    await noteContributor(db, 2, "github:2", false, at("2026-11-21T00:00:00Z"));
    // A second pull request moves the day forward, without counting the person twice.
    await noteContributor(db, 1, "github:2", false, at("2026-11-25T00:00:00Z"));
    expect(await activeDevelopers(db, 1, at("2026-12-02T00:00:00Z"))).toBe(2);
    expect(await activeDevelopers(db, 1, at("2026-12-24T00:00:00Z"))).toBe(1);
    await pruneContributors(db, at("2027-01-05T00:00:00Z"));
    expect(raw.prepare("SELECT who FROM contributors WHERE org_id = 1 ORDER BY who").all()).toEqual([{ who: "github:2" }, { who: "gitlab:gitlab.com:2" }]);
  });

  it("sets the add-on's quantity on the subscription once a day, from the next renewal, and logs the change", async () => {
    subs.sub_1 = sub("sub_1", 1, "active");
    await syncSubscription(env(), "sub_1");
    const now = at("2026-12-02T00:00:00Z");
    for (let i = 0; i < 12; i++) await noteContributor(db, 1, `github:${i}`, false, now);
    calls = [];
    expect(await syncDevelopers(env(), now)).toBe(1);
    expect(posted).toEqual([
      {
        "subscription_items[item_price_id][0]": "Voxium-Team-USD-Monthly",
        "subscription_items[quantity][0]": "1",
        "subscription_items[item_price_id][1]": "Voxium-Developer-USD-Monthly",
        "subscription_items[quantity][1]": "2",
        replace_items_list: "true",
        prorate: "false",
        invoice_immediately: "false",
      },
    ]);
    expect(billingRow(1)).toMatchObject({ extra_developers: 2 });
    // Not again the same day, and not at all while the count stays.
    expect(await syncDevelopers(env(), at("2026-12-02T12:00:00Z"))).toBe(0);
    expect(await syncDevelopers(env(), at("2026-12-03T01:00:00Z"))).toBe(0);
    expect(posted.length).toBe(1);
    // Back within the plan: the add-on leaves the subscription.
    raw.prepare("DELETE FROM contributors WHERE who IN ('github:0', 'github:1', 'github:2')").run();
    expect(await syncDevelopers(env(), at("2026-12-04T02:00:00Z"))).toBe(1);
    expect(posted[1]).not.toHaveProperty("subscription_items[item_price_id][1]");
    expect(billingRow(1)).toMatchObject({ extra_developers: 0 });
    const log = raw.prepare("SELECT detail FROM audit_log WHERE org_id = 1 AND action = 'billing_developers_changed' ORDER BY id").all() as Array<{ detail: string }>;
    expect(log.map((l) => l.detail)).toEqual(["0 to 2 developers beyond the plan", "2 to 0 developers beyond the plan"]);
  });

  it("reads the developers a subscription pays for back from Chargebee", async () => {
    subs.sub_1 = { ...sub("sub_1", 1, "active"), subscription_items: [{ item_price_id: "Voxium-Team-USD-Monthly", item_type: "plan" }, { item_price_id: "Voxium-Developer-USD-Monthly", item_type: "addon", quantity: 4 }] };
    await syncSubscription(env(), "sub_1");
    expect(billingRow(1)).toMatchObject({ plan: "team", extra_developers: 4 });
  });

  it("pauses AI reviews for the rest of the month once a plan's allowance is used, over GitHub, GitLab, fix suggestions and debt paydown", async () => {
    addRepo(1, 1, true, "active");
    subs.sub_1 = sub("sub_1", 1, "active");
    await syncSubscription(env(), "sub_1");
    const insert = raw.prepare("INSERT INTO advisory_runs (repo_id, head_sha, created_at) VALUES (1, ?, ?)");
    for (let i = 0; i < 298; i++) insert.run(`sha${i}`, "2026-12-01 10:00:00");
    // A run of debt paydown counts as a review; other AI help on pages does not.
    raw.prepare("INSERT INTO users (id, github_id, login) VALUES (90, 9090, 'payer')").run();
    raw.prepare("INSERT INTO ai_calls (org_id, user_id, kind, created_at) VALUES (1, 90, 'debt_paydown', '2026-12-02 00:00:00'), (1, 90, 'risk_review', '2026-12-02 00:00:00')").run();
    insert.run("old", "2026-11-30 23:59:59");
    const now = at("2026-12-15T00:00:00Z");
    expect(await reviewAllowance(env(), 1, now)).toEqual({ ok: true, plan: "team", used: 299, limit: 300 });
    // An AI fix suggestion on a pull request counts as a review too.
    raw.prepare("INSERT INTO pr_ai_runs (repo_id, head_sha, kind, created_at) VALUES (1, 'last', 'fixes', '2026-12-14 00:00:00')").run();
    const full = await reviewAllowance(env(), 1, now);
    expect(full).toMatchObject({ ok: false, used: 300, limit: 300 });
    expect(full.reason).toBe("this organization has used the 300 AI reviews its Team plan includes this month. They start again on 1 January.");
    expect((await reviewAllowance(env(), 1, at("2027-01-01T00:00:00Z"))).ok).toBe(true);
    // Without billing, nothing is counted or paused.
    expect(await reviewAllowance({ DB: db }, 1, now)).toEqual({ ok: true, plan: "org", used: 0, limit: Infinity });
  });

  it("says what each plan includes, with Chargebee's price per developer", () => {
    const by = (item: string) => PRICES.filter((p) => p.item_id === item);
    const prices = { team: by("Voxium-Team"), org: by("Voxium-Org"), developer: by("Voxium-Developer") };
    expect(planAllowanceText(prices, "team")).toBe("Includes 10 developers, then $10 a month for each one more, and 300 AI reviews a month.");
    expect(planAllowanceText(prices, "org")).toBe("Includes 25 developers, then $10 a month for each one more, and 1,500 AI reviews a month.");
    expect(planAllowanceText({ ...prices, developer: [] }, "org")).toBe("Includes 25 developers, and 1,500 AI reviews a month.");
  });
});

describe("heads-ups to Owners before billing changes", () => {
  function addUser(id: number, orgId: number, role: string, email: string | null, verified = 1, suspended: string | null = null) {
    raw.prepare("INSERT INTO users (id, github_id, login, email, email_verified, suspended_at) VALUES (?, ?, ?, ?, ?, ?)").run(id, 100 + id, `u${id}`, email, verified, suspended);
    raw.prepare("INSERT INTO memberships (user_id, org_id, role, state) VALUES (?, ?, ?, 'active')").run(id, orgId, role);
  }
  beforeEach(() => {
    addUser(1, 1, "owner", "boss@acme.test");
    addUser(2, 1, "owner", "unverified@acme.test", 0);
    addUser(3, 1, "member", "dev@acme.test");
    addUser(4, 1, "owner", "gone@acme.test", 1, "2026-11-01 00:00:00");
    addUser(5, 1, "team_leader", "lead@acme.test");
  });

  it("writes only to Owners with a verified address and an account in use", async () => {
    expect(await ownerEmails(db, 1)).toEqual(["boss@acme.test"]);
    expect(await ownerEmails(db, 2)).toEqual([]);
  });

  it("tells Owners before a renewal charges more developers, once for each new count", async () => {
    subs.sub_1 = sub("sub_1", 1, "active");
    await syncSubscription(env(), "sub_1");
    const now = new Date("2026-12-02T00:00:00Z");
    for (let i = 0; i < 12; i++) await noteContributor(db, 1, `github:${i}`, false, now);
    await syncDevelopers(env(), now);
    expect(mails).toHaveLength(1);
    expect(mails[0].to).toEqual(["boss@acme.test"]);
    expect(mails[0].subject).toBe("acme1: 2 developers beyond the Team plan");
    expect(mails[0].text).toContain("acme1 has 12 developers");
    expect(mails[0].text).toContain("So from the renewal on 2 January 2027, 2 more developers are charged at $10 a month each.");
    expect(mails[0].text).toContain("https://voxium.example/orgs/1/settings#billing");
    // Fewer developers: no email. The same count again in the term: no second email.
    raw.prepare("DELETE FROM contributors WHERE who = 'github:0'").run();
    await syncDevelopers(env(), new Date("2026-12-03T01:00:00Z"));
    raw.prepare("INSERT INTO contributors (org_id, who, last_seen) VALUES (1, 'github:0', '2026-12-04 00:00:00')").run();
    await syncDevelopers(env(), new Date("2026-12-04T02:00:00Z"));
    expect(mails).toHaveLength(1);
  });

  it("tells Owners at 80% of the month's AI reviews and when they are used up, each once a month", async () => {
    const now = new Date("2026-12-15T00:00:00Z");
    expect(await reviewsHeadsUp(env(), 1, "team", 239, 300, now)).toBe(false);
    expect(await reviewsHeadsUp(env(), 1, "team", 240, 300, now)).toBe(true);
    expect(await reviewsHeadsUp(env(), 1, "team", 250, 300, now)).toBe(false);
    expect(await reviewsHeadsUp(env(), 1, "team", 300, 300, now)).toBe(true);
    expect(await reviewsHeadsUp(env(), 1, "team", 301, 300, now)).toBe(false);
    expect(mails.map((m) => m.subject)).toEqual(["acme1: 80% of December's AI reviews used", "acme1: the AI reviews of December are used up"]);
    expect(mails[1].text).toContain("The advisory review is paused until 1 January");
    // A new month starts over; no limit, no email.
    expect(await reviewsHeadsUp(env(), 1, "team", 240, 300, new Date("2027-01-20T00:00:00Z"))).toBe(true);
    expect(await reviewsHeadsUp(env(), 1, "team", 9999, Infinity, now)).toBe(false);
  });

  it("tries again next time when no Owner could be written to", async () => {
    const row = { org_id: 1, customer_id: "voxium-org-1", subscription_id: "s", plan: "team" as const, item_price_id: "Voxium-Team-USD-Monthly", status: "active", term_end: null, updated_at: "" };
    mailFails = true;
    expect(await developersHeadsUp(env(), row, 11, 1, PRICES[3])).toBe(false);
    mailFails = false;
    expect(await developersHeadsUp(env(), row, 11, 1, PRICES[3])).toBe(true);
    expect(mails[0].text).toContain("So from the next renewal, 1 more developer is charged at $10 a month each.");
    expect(await developersHeadsUp(env(), row, 11, 1, PRICES[3])).toBe(false);
  });
});

