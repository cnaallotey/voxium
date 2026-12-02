/**
 * Plans: what an organization's Chargebee subscription gives it, and the limits of the free plan. The limits apply
 * only to new things: a repository already checked, a token, a webhook or a rule set already there keeps working.
 */
import { chargebeeOn, listPlanPrices, PLAN_ITEMS, retrieveSubscription, type ChargebeeEnv, type ItemPrice, type PaidPlan, type Subscription } from "./chargebee";
import type { D1Database } from "./d1";
import type { Env } from "./env";
import { audit } from "./store";

export type Plan = "free" | PaidPlan;
export const PLAN_NAMES: Record<Plan, string> = { free: "Free", team: "Team", org: "Organization" };
const RANK: Record<Plan, number> = { free: 0, team: 1, org: 2 };

/** Private repositories and GitLab projects the free plan checks. */
export const FREE_PRIVATE = 1;

/** Statuses in which a subscription gives its plan. A cancelled one still gives it to the end of its term (non_renewing). */
const ENTITLED = new Set(["active", "in_trial", "non_renewing"]);

export const customerIdFor = (orgId: number) => `voxium-org-${orgId}`;
export function orgIdOfCustomer(id: string | undefined | null): number | null {
  const m = /^voxium-org-([1-9]\d{0,11})$/.exec(id ?? "");
  return m ? Number(m[1]) : null;
}

export const planOfItem = (itemId: string): PaidPlan | null => (Object.keys(PLAN_ITEMS) as PaidPlan[]).find((p) => PLAN_ITEMS[p] === itemId) ?? null;

/** The plan price a subscription is on: its first plan item. */
export const planPriceOf = (sub: Subscription): string | null => (sub.subscription_items?.find((i) => !i.item_type || i.item_type === "plan") ?? sub.subscription_items?.[0])?.item_price_id ?? null;

/** The plan a subscription gives now, or null. A price no longer listed is told by its item's name at the start. */
export function planOfSubscription(sub: Subscription, prices: ItemPrice[]): PaidPlan | null {
  if (!ENTITLED.has(sub.status)) return null;
  const priceId = planPriceOf(sub);
  if (!priceId) return null;
  const known = prices.find((p) => p.id === priceId);
  if (known) return planOfItem(known.item_id);
  return (Object.keys(PLAN_ITEMS) as PaidPlan[]).find((p) => priceId.startsWith(`${PLAN_ITEMS[p]}-`)) ?? null;
}

export interface BillingRow {
  org_id: number;
  customer_id: string;
  subscription_id: string | null;
  plan: PaidPlan | null;
  item_price_id: string | null;
  status: string | null;
  term_end: string | null;
  updated_at: string;
}

export async function getBilling(db: D1Database, orgId: number): Promise<BillingRow | null> {
  return db.prepare("SELECT * FROM org_billing WHERE org_id = ?").bind(orgId).first<BillingRow>();
}

export interface Entitlement {
  plan: Plan;
  /** False when billing is not set up: then nothing is limited. */
  enforced: boolean;
}

export async function entitlement(env: Pick<Env, "DB" | "CHARGEBEE_SITE" | "CHARGEBEE_API_KEY">, orgId: number): Promise<Entitlement> {
  if (!chargebeeOn(env)) return { plan: "org", enforced: false };
  return { plan: (await getBilling(env.DB, orgId))?.plan ?? "free", enforced: true };
}

/**
 * Null when the organization's plan covers `what`, otherwise why not, to show the person who asked. `what` starts the
 * sentence, such as "The advisory review".
 */
export async function needPlan(env: Pick<Env, "DB" | "CHARGEBEE_SITE" | "CHARGEBEE_API_KEY">, orgId: number, need: PaidPlan, what: string): Promise<string | null> {
  const e = await entitlement(env, orgId);
  if (!e.enforced || RANK[e.plan] >= RANK[need]) return null;
  return `${what} needs the ${PLAN_NAMES[need]} plan. An Owner can subscribe on the organization's settings page.`;
}

/** Private repositories and GitLab projects of the organization that Voxium checks, besides the repository `except`. */
async function privateInUse(db: D1Database, orgId: number, except: number | null): Promise<number> {
  const repos = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM repos r WHERE r.org_id = ? AND r.is_private = 1 AND r.id != ?
         AND (r.status != 'connected' OR EXISTS (SELECT 1 FROM analyses a WHERE a.repo_id = r.id AND a.kind = 'pr_check'))`,
    )
    .bind(orgId, except ?? -1)
    .first<{ n: number }>();
  const gitlab = await db.prepare("SELECT COUNT(*) AS n FROM gitlab_projects WHERE org_id = ? AND is_private = 1").bind(orgId).first<{ n: number }>();
  return (repos?.n ?? 0) + (gitlab?.n ?? 0);
}

async function inUse(db: D1Database, repoId: number): Promise<boolean> {
  const row = await db
    .prepare("SELECT 1 AS y FROM repos r WHERE r.id = ? AND (r.status != 'connected' OR EXISTS (SELECT 1 FROM analyses a WHERE a.repo_id = r.id AND a.kind = 'pr_check'))")
    .bind(repoId)
    .first<{ y: number }>();
  return !!row;
}

export const PRIVATE_LIMIT_TEXT = `The free plan checks ${FREE_PRIVATE} private repository or GitLab project. Subscribe to the Team plan on the organization's settings page to check more.`;

/**
 * Whether the free plan stops Voxium from starting to check this GitHub repository. A public repository, and one Voxium
 * checks already, are never stopped.
 */
export async function privateRepoBlocked(env: Pick<Env, "DB" | "CHARGEBEE_SITE" | "CHARGEBEE_API_KEY">, orgId: number, repo: { id: number; is_private: number }): Promise<boolean> {
  if (!repo.is_private) return false;
  const e = await entitlement(env, orgId);
  if (!e.enforced || e.plan !== "free") return false;
  if (await inUse(env.DB, repo.id)) return false;
  return (await privateInUse(env.DB, orgId, repo.id)) >= FREE_PRIVATE;
}

/** Whether the free plan stops the organization from connecting another private or internal GitLab project. */
export async function privateGitlabBlocked(env: Pick<Env, "DB" | "CHARGEBEE_SITE" | "CHARGEBEE_API_KEY">, orgId: number, isPrivate: boolean): Promise<boolean> {
  if (!isPrivate) return false;
  const e = await entitlement(env, orgId);
  if (!e.enforced || e.plan !== "free") return false;
  return (await privateInUse(env.DB, orgId, null)) >= FREE_PRIVATE;
}

const iso = (seconds: number | undefined) => (seconds ? new Date(seconds * 1000).toISOString() : null);

/**
 * Bring an organization's plan in step with one of its subscriptions, read from Chargebee now. Returns the organization
 * and its plan, or null for a subscription that is not an organization's of this Voxium. Another subscription of the
 * same organization that still gives a plan is not replaced by one that gives none.
 */
export async function syncSubscription(env: Pick<Env, "DB"> & ChargebeeEnv, subscriptionId: string): Promise<{ orgId: number; plan: PaidPlan | null } | null> {
  const sub = await retrieveSubscription(env, subscriptionId);
  if (!sub) return markGone(env.DB, subscriptionId);
  const orgId = orgIdOfCustomer(sub.customer_id);
  if (orgId === null) return null;
  const org = await env.DB.prepare("SELECT id FROM orgs WHERE id = ?").bind(orgId).first<{ id: number }>();
  if (!org) return null;
  const plan = planOfSubscription(sub, await listPlanPrices(env));
  const before = await getBilling(env.DB, orgId);
  if (before?.subscription_id && before.subscription_id !== sub.id && before.plan && !plan) return { orgId, plan: before.plan };
  await env.DB.prepare(
    `INSERT INTO org_billing (org_id, customer_id, subscription_id, plan, item_price_id, status, term_end, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(org_id) DO UPDATE SET customer_id = excluded.customer_id, subscription_id = excluded.subscription_id, plan = excluded.plan,
       item_price_id = excluded.item_price_id, status = excluded.status, term_end = excluded.term_end, updated_at = excluded.updated_at`,
  )
    .bind(orgId, sub.customer_id, sub.id, plan, planPriceOf(sub), sub.status, iso(sub.current_term_end))
    .run();
  if ((before?.plan ?? null) !== plan) await audit(env.DB, orgId, null, "billing_plan_changed", `${PLAN_NAMES[before?.plan ?? "free"]} to ${PLAN_NAMES[plan ?? "free"]} (${sub.status})`);
  return { orgId, plan };
}

/** A subscription Chargebee no longer has gives no plan. */
async function markGone(db: D1Database, subscriptionId: string): Promise<{ orgId: number; plan: null } | null> {
  const row = await db.prepare("SELECT * FROM org_billing WHERE subscription_id = ?").bind(subscriptionId).first<BillingRow>();
  if (!row) return null;
  await db.prepare("UPDATE org_billing SET plan = NULL, status = 'deleted', updated_at = datetime('now') WHERE org_id = ?").bind(row.org_id).run();
  if (row.plan) await audit(db, row.org_id, null, "billing_plan_changed", `${PLAN_NAMES[row.plan]} to Free (deleted)`);
  return { orgId: row.org_id, plan: null };
}

/**
 * Read again the subscriptions whose term ended a day ago or more and that still give a plan, in case a webhook was
 * missed. At most `limit` a run.
 */
export async function resyncEnded(env: Pick<Env, "DB"> & ChargebeeEnv, now: Date, limit = 20): Promise<number> {
  if (!chargebeeOn(env)) return 0;
  const cutoff = new Date(now.getTime() - 86_400_000).toISOString();
  const rows = (
    await env.DB.prepare("SELECT subscription_id FROM org_billing WHERE plan IS NOT NULL AND subscription_id IS NOT NULL AND term_end IS NOT NULL AND term_end < ? LIMIT ?")
      .bind(cutoff, limit)
      .all<{ subscription_id: string }>()
  ).results;
  let n = 0;
  for (const r of rows) {
    try {
      await syncSubscription(env, r.subscription_id);
      n++;
    } catch (err) {
      console.error("billing resync failed", r.subscription_id, (err as Error).message);
    }
  }
  return n;
}

/** "$50 a month", from a plan price. */
export function priceLabel(p: ItemPrice): string {
  const amount = (p.price ?? 0) / 100;
  const money = new Intl.NumberFormat("en-US", { style: "currency", currency: p.currency_code, minimumFractionDigits: amount % 1 ? 2 : 0 }).format(amount);
  const unit = p.period_unit ?? "month";
  const every = (p.period ?? 1) === 1 ? `a ${unit}` : `every ${p.period} ${unit}s`;
  return `${money} ${every}`;
}

/** The prices of each paid plan, monthly first, or null when billing is off or Chargebee cannot be reached. */
export async function planPrices(env: ChargebeeEnv): Promise<Record<PaidPlan, ItemPrice[]> | null> {
  if (!chargebeeOn(env)) return null;
  try {
    const prices = await listPlanPrices(env);
    const order = { day: 0, week: 1, month: 2, year: 3 } as const;
    const of = (plan: PaidPlan) =>
      prices.filter((p) => p.item_id === PLAN_ITEMS[plan]).sort((a, b) => order[a.period_unit ?? "month"] - order[b.period_unit ?? "month"] || (a.period ?? 1) - (b.period ?? 1));
    return { team: of("team"), org: of("org") };
  } catch (err) {
    console.error("chargebee prices unavailable", (err as Error).message);
    return null;
  }
}

/** A plan's first price as the headline ("$50", " / month"), and the others as a line under it ("or $500 a year"). */
export function priceHeadline(prices: ItemPrice[]): { price: string; unit: string; more: string } | null {
  if (!prices.length) return null;
  const [amount, ...rest] = priceLabel(prices[0]).split(" ");
  return { price: amount, unit: ` ${rest.join(" ").replace(/^a /, "/ ")}`, more: prices.slice(1).map((p) => `or ${priceLabel(p)}`).join(", ") };
}
