/**
 * Chargebee's API, called only from the server with the site's API key (HTTP Basic, the key as the user name). Only
 * what billing needs: the plans' prices, a subscription, the hosted checkout and the customer portal.
 */
import { safeEqual } from "./crypto";
import type { Env } from "./env";

/** The Chargebee items (Product Catalog 2.0) behind Voxium's paid plans. */
export const PLAN_ITEMS = { team: "Voxium-Team", org: "Voxium-Org" } as const;
export type PaidPlan = keyof typeof PLAN_ITEMS;
/** The add-on, priced per developer, for developers beyond those a plan includes. */
export const DEVELOPER_ITEM = "Voxium-Developer";

export type ChargebeeEnv = Pick<Env, "CHARGEBEE_SITE" | "CHARGEBEE_API_KEY">;

/** Billing is on only with a site and a key. Without them every feature stays open, as before billing existed. */
export function chargebeeOn(env: ChargebeeEnv): boolean {
  return !!env.CHARGEBEE_API_KEY && /^[a-z0-9][a-z0-9-]{0,62}$/.test(env.CHARGEBEE_SITE ?? "");
}

export class ChargebeeError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type Params = Record<string, string | number | boolean | undefined>;

const form = (params: Params) => {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) out.append(k, String(v));
  return out;
};

async function call<T>(env: ChargebeeEnv, method: "GET" | "POST", path: string, params: Params = {}): Promise<T> {
  if (!chargebeeOn(env)) throw new ChargebeeError(0, "Chargebee is not set up.");
  const url = new URL(`https://${env.CHARGEBEE_SITE}.chargebee.com/api/v2/${path}`);
  const body = form(params);
  if (method === "GET") url.search = body.toString();
  const res = await fetch(url, {
    method,
    headers: {
      authorization: `Basic ${btoa(`${env.CHARGEBEE_API_KEY}:`)}`,
      accept: "application/json",
      ...(method === "POST" ? { "content-type": "application/x-www-form-urlencoded" } : {}),
    },
    body: method === "POST" ? body.toString() : undefined,
    signal: AbortSignal.timeout(10_000),
  });
  const json = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!res.ok || !json) throw new ChargebeeError(res.status, json?.message ?? `Chargebee answered ${res.status}.`);
  return json;
}

export interface ItemPrice {
  id: string;
  item_id: string;
  name?: string;
  external_name?: string;
  /** In the currency's minor unit, such as cents. */
  price?: number;
  currency_code: string;
  period?: number;
  period_unit?: "day" | "week" | "month" | "year";
  status?: string;
}

export interface Subscription {
  id: string;
  customer_id: string;
  status: string;
  subscription_items?: Array<{ item_price_id: string; item_type?: string; quantity?: number }>;
  /** Seconds since the epoch. */
  current_term_end?: number;
}

let priceCache: { site: string; at: number; prices: ItemPrice[] } | null = null;
const PRICE_TTL = 10 * 60_000;

/** The active prices of the paid plans, kept for ten minutes. */
export async function listPlanPrices(env: ChargebeeEnv, now = Date.now()): Promise<ItemPrice[]> {
  if (priceCache && priceCache.site === env.CHARGEBEE_SITE && now - priceCache.at < PRICE_TTL) return priceCache.prices;
  const prices: ItemPrice[] = [];
  for (const item of [...Object.values(PLAN_ITEMS), DEVELOPER_ITEM]) {
    const page = await call<{ list: Array<{ item_price: ItemPrice }> }>(env, "GET", "item_prices", { "item_id[is]": item, "status[is]": "active", limit: 50 });
    prices.push(...page.list.map((l) => l.item_price).filter((p) => p.item_id === item));
  }
  priceCache = { site: env.CHARGEBEE_SITE!, at: now, prices };
  return prices;
}

export function clearPriceCache(): void {
  priceCache = null;
}

/** A subscription as Chargebee has it now, or null when Chargebee has no such subscription. */
export async function retrieveSubscription(env: ChargebeeEnv, id: string): Promise<Subscription | null> {
  try {
    return (await call<{ subscription: Subscription }>(env, "GET", `subscriptions/${encodeURIComponent(id)}`)).subscription;
  } catch (err) {
    if (err instanceof ChargebeeError && err.status === 404) return null;
    throw err;
  }
}

export interface HostedPage {
  id: string;
  state: string;
  url?: string;
  content?: { subscription?: Subscription };
}

export async function retrieveHostedPage(env: ChargebeeEnv, id: string): Promise<HostedPage> {
  return (await call<{ hosted_page: HostedPage }>(env, "GET", `hosted_pages/${encodeURIComponent(id)}`)).hosted_page;
}

/** The developer add-on of a checkout or an update, when there are developers beyond those the plan includes. */
type Extra = { itemPriceId: string; quantity: number } | null | undefined;
const extraParams = (extra: Extra): Params =>
  extra && extra.quantity > 0 ? { "subscription_items[item_price_id][1]": extra.itemPriceId, "subscription_items[quantity][1]": extra.quantity } : {};

/** The developer add-on price that goes with a plan price: the same currency and billing period. */
export function developerPriceFor(prices: ItemPrice[], plan: ItemPrice): ItemPrice | undefined {
  return prices.find((p) => p.item_id === DEVELOPER_ITEM && p.currency_code === plan.currency_code && p.period_unit === plan.period_unit && (p.period ?? 1) === (plan.period ?? 1));
}

/** A checkout page for a new subscription to one plan price, for the customer of one organization. */
export async function checkoutNew(
  env: ChargebeeEnv,
  o: { customerId: string; email?: string | null; company?: string; itemPriceId: string; extra?: Extra; redirectUrl: string; cancelUrl: string },
): Promise<string> {
  const page = await call<{ hosted_page: HostedPage }>(env, "POST", "hosted_pages/checkout_new_for_items", {
    "subscription_items[item_price_id][0]": o.itemPriceId,
    "subscription_items[quantity][0]": 1,
    ...extraParams(o.extra),
    "customer[id]": o.customerId,
    "customer[email]": o.email ?? undefined,
    "customer[company]": o.company,
    redirect_url: o.redirectUrl,
    cancel_url: o.cancelUrl,
  });
  if (!page.hosted_page.url) throw new ChargebeeError(0, "Chargebee gave no checkout page.");
  return page.hosted_page.url;
}

/** A checkout page that moves an existing subscription to another plan price. */
export async function checkoutExisting(env: ChargebeeEnv, o: { subscriptionId: string; itemPriceId: string; extra?: Extra; redirectUrl: string; cancelUrl: string }): Promise<string> {
  const page = await call<{ hosted_page: HostedPage }>(env, "POST", "hosted_pages/checkout_existing_for_items", {
    "subscription[id]": o.subscriptionId,
    "subscription_items[item_price_id][0]": o.itemPriceId,
    "subscription_items[quantity][0]": 1,
    ...extraParams(o.extra),
    replace_items_list: true,
    redirect_url: o.redirectUrl,
    cancel_url: o.cancelUrl,
  });
  if (!page.hosted_page.url) throw new ChargebeeError(0, "Chargebee gave no checkout page.");
  return page.hosted_page.url;
}

/**
 * Set a subscription to its plan price and the developers beyond those it includes. The new count is billed from the
 * next renewal: nothing is charged now, and nothing is refunded for a period already paid.
 */
export async function updateDevelopers(env: ChargebeeEnv, subscriptionId: string, planPriceId: string, extra: Extra): Promise<void> {
  await call(env, "POST", `subscriptions/${encodeURIComponent(subscriptionId)}/update_for_items`, {
    "subscription_items[item_price_id][0]": planPriceId,
    "subscription_items[quantity][0]": 1,
    ...extraParams(extra),
    replace_items_list: true,
    prorate: false,
    invoice_immediately: false,
  });
}

/** A one-time link to the customer portal, where an Owner changes the card, sees invoices or cancels. */
export async function portalSession(env: ChargebeeEnv, customerId: string, redirectUrl: string): Promise<string> {
  const s = await call<{ portal_session: { access_url: string } }>(env, "POST", "portal_sessions", { "customer[id]": customerId, redirect_url: redirectUrl });
  return s.portal_session.access_url;
}

/** Whether a request carries the Basic authentication set on Chargebee's webhook. */
export function webhookAuthorized(header: string | null, user: string | undefined, password: string | undefined): boolean {
  if (!user || !password || !header?.startsWith("Basic ")) return false;
  let given: string;
  try {
    given = atob(header.slice(6).trim());
  } catch {
    return false;
  }
  return safeEqual(given, `${user}:${password}`);
}
