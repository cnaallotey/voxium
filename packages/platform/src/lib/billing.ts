/**
 * Plans: what an organization's Chargebee subscription gives it, and the limits of the free plan. The limits apply
 * only to new things: a repository already checked, a token, a webhook or a rule set already there keeps working.
 */
import { chargebeeOn, DEVELOPER_ITEM, developerPriceFor, listPlanPrices, PLAN_ITEMS, retrieveSubscription, updateDevelopers, type ChargebeeEnv, type ItemPrice, type PaidPlan, type Subscription } from "./chargebee";
import type { D1Database } from "./d1";
import type { Env } from "./env";
import { sendMail } from "./mail";
import { claimNotice } from "./notify";
import { audit } from "./store";

export type Plan = "free" | PaidPlan;
export const PLAN_NAMES: Record<Plan, string> = { free: "Free", team: "Team", org: "Organization" };
const RANK: Record<Plan, number> = { free: 0, team: 1, org: 2 };

/** Private repositories and GitLab projects the free plan checks. */
export const FREE_PRIVATE = 1;

/**
 * What each plan includes: the developers its price covers (more are billed per developer) and the AI reviews a month.
 * Free has no developers to bill, and a small allowance for a review that was turned on before plans existed.
 */
export const PLAN_LIMITS: Record<Plan, { developers: number; reviews: number }> = {
  free: { developers: Infinity, reviews: 50 },
  team: { developers: 10, reviews: 300 },
  org: { developers: 25, reviews: 1500 },
};

/** A developer counts for 30 days after their last pull request or merge request that Voxium checked. */
const ACTIVE_DAYS = 30;
const sqlTime = (d: Date) => d.toISOString().replace("T", " ").slice(0, 19);

/** Note that someone opened a pull request or merge request that Voxium checked. Bots never count. */
export async function noteContributor(db: D1Database, orgId: number, who: string, bot: boolean, now = new Date()): Promise<void> {
  if (bot) return;
  await db
    .prepare("INSERT INTO contributors (org_id, who, last_seen) VALUES (?, ?, ?) ON CONFLICT(org_id, who) DO UPDATE SET last_seen = excluded.last_seen")
    .bind(orgId, who, sqlTime(now))
    .run();
}

/** The organization's developers: people who opened a pull request or merge request Voxium checked in the last 30 days. */
export async function activeDevelopers(db: D1Database, orgId: number, now = new Date()): Promise<number> {
  const since = sqlTime(new Date(now.getTime() - ACTIVE_DAYS * 86_400_000));
  return (await db.prepare("SELECT COUNT(*) AS n FROM contributors WHERE org_id = ? AND last_seen >= ?").bind(orgId, since).first<{ n: number }>())?.n ?? 0;
}

/** Forget people not seen for twice the period that counts. */
export async function pruneContributors(db: D1Database, now = new Date()): Promise<void> {
  await db.prepare("DELETE FROM contributors WHERE last_seen < ?").bind(sqlTime(new Date(now.getTime() - 2 * ACTIVE_DAYS * 86_400_000))).run();
}

/** The developers beyond those a plan includes, which are billed one by one. */
export const extraDevelopers = (plan: Plan, developers: number) => Math.max(0, developers - PLAN_LIMITS[plan].developers);

/**
 * The AI reviews an organization has used this month (UTC), its allowance, and whether one more may run. Billing that
 * is not set up limits nothing.
 */
export async function reviewAllowance(env: Pick<Env, "DB" | "CHARGEBEE_SITE" | "CHARGEBEE_API_KEY">, orgId: number, now = new Date()): Promise<{ ok: boolean; plan: Plan; used: number; limit: number; reason?: string }> {
  const e = await entitlement(env, orgId);
  const limit = PLAN_LIMITS[e.plan].reviews;
  if (!e.enforced) return { ok: true, plan: e.plan, used: 0, limit: Infinity };
  const start = sqlTime(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
  const n = async (sql: string) => (await env.DB.prepare(sql).bind(orgId, start).first<{ n: number }>())?.n ?? 0;
  const used =
    (await n("SELECT COUNT(*) AS n FROM advisory_runs a JOIN repos r ON r.id = a.repo_id WHERE r.org_id = ? AND a.created_at >= ?")) +
    (await n("SELECT COUNT(*) AS n FROM gitlab_advisory_runs a JOIN gitlab_projects p ON p.id = a.gl_project_id WHERE p.org_id = ? AND a.created_at >= ?")) +
    (await n("SELECT COUNT(*) AS n FROM bitbucket_advisory_runs a JOIN bitbucket_repos b ON b.id = a.bb_repo_id WHERE b.org_id = ? AND a.created_at >= ?")) +
    // AI fix suggestions on pull requests count as reviews too.
    (await n("SELECT COUNT(*) AS n FROM pr_ai_runs a JOIN repos r ON r.id = a.repo_id WHERE r.org_id = ? AND a.created_at >= ? AND a.kind = 'fixes'")) +
    // So do each run of debt paydown and each question about the architecture.
    (await n("SELECT COUNT(*) AS n FROM ai_calls WHERE org_id = ? AND created_at >= ? AND kind IN ('debt_paydown', 'ask')"));
  if (used < limit) return { ok: true, plan: e.plan, used, limit };
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
  return { ok: false, plan: e.plan, used, limit, reason: `this organization has used the ${limit} AI reviews its ${PLAN_NAMES[e.plan]} plan includes this month. They start again on ${next}.` };
}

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
  extra_developers?: number;
  developers_synced_at?: string | null;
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

/** Private repositories, GitLab projects and Bitbucket repositories of the organization that Voxium checks, besides the repository `except`. */
async function privateInUse(db: D1Database, orgId: number, except: number | null): Promise<number> {
  const repos = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM repos r WHERE r.org_id = ? AND r.is_private = 1 AND r.id != ?
         AND (r.status != 'connected' OR EXISTS (SELECT 1 FROM analyses a WHERE a.repo_id = r.id AND a.kind = 'pr_check'))`,
    )
    .bind(orgId, except ?? -1)
    .first<{ n: number }>();
  const gitlab = await db.prepare("SELECT COUNT(*) AS n FROM gitlab_projects WHERE org_id = ? AND is_private = 1").bind(orgId).first<{ n: number }>();
  const bitbucket = await db.prepare("SELECT COUNT(*) AS n FROM bitbucket_repos WHERE org_id = ? AND is_private = 1").bind(orgId).first<{ n: number }>();
  return (repos?.n ?? 0) + (gitlab?.n ?? 0) + (bitbucket?.n ?? 0);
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

/** Whether the free plan stops the organization from connecting another private or internal GitLab project, or private Bitbucket repository. */
export async function privateGitlabBlocked(env: Pick<Env, "DB" | "CHARGEBEE_SITE" | "CHARGEBEE_API_KEY">, orgId: number, isPrivate: boolean): Promise<boolean> {
  if (!isPrivate) return false;
  const e = await entitlement(env, orgId);
  if (!e.enforced || e.plan !== "free") return false;
  return (await privateInUse(env.DB, orgId, null)) >= FREE_PRIVATE;
}

/** The same limit, for a Bitbucket repository: every private repository Voxium checks counts, wherever it is. */
export const privateBitbucketBlocked = privateGitlabBlocked;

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
  const extra = sub.subscription_items?.filter((i) => i.item_type === "addon" && i.item_price_id.startsWith(`${DEVELOPER_ITEM}-`)).reduce((n, i) => n + (i.quantity ?? 0), 0) ?? 0;
  await env.DB.prepare("UPDATE org_billing SET extra_developers = ? WHERE org_id = ?").bind(extra, orgId).run();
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
/** The paid plans' prices, shortest period first, and the per-developer add-on's prices beside them. */
export type PlanPrices = Record<PaidPlan, ItemPrice[]> & { developer: ItemPrice[] };

export async function planPrices(env: ChargebeeEnv): Promise<PlanPrices | null> {
  if (!chargebeeOn(env)) return null;
  try {
    const prices = await listPlanPrices(env);
    const order = { day: 0, week: 1, month: 2, year: 3 } as const;
    const of = (plan: PaidPlan) =>
      prices.filter((p) => p.item_id === PLAN_ITEMS[plan]).sort((a, b) => order[a.period_unit ?? "month"] - order[b.period_unit ?? "month"] || (a.period ?? 1) - (b.period ?? 1));
    return { team: of("team"), org: of("org"), developer: prices.filter((p) => p.item_id === DEVELOPER_ITEM) };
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

/**
 * Bring each paying organization's developer count in step with Chargebee, at most once a day each: the developers
 * beyond those its plan includes, billed from the next renewal. At most `limit` organizations a run.
 */
export async function syncDevelopers(env: Pick<Env, "DB" | "APP_URL" | "RESEND_API_KEY" | "EMAIL_FROM"> & ChargebeeEnv, now: Date, limit = 20): Promise<number> {
  if (!chargebeeOn(env)) return 0;
  const dayAgo = sqlTime(new Date(now.getTime() - 86_400_000));
  const rows = (
    await env.DB.prepare(
      "SELECT * FROM org_billing WHERE plan IS NOT NULL AND subscription_id IS NOT NULL AND item_price_id IS NOT NULL AND (developers_synced_at IS NULL OR developers_synced_at < ?) ORDER BY developers_synced_at LIMIT ?",
    )
      .bind(dayAgo, limit)
      .all<BillingRow>()
  ).results;
  let changed = 0;
  const prices = rows.length ? await listPlanPrices(env) : [];
  for (const row of rows) {
    try {
      const developers = await activeDevelopers(env.DB, row.org_id, now);
      const extra = extraDevelopers(row.plan!, developers);
      if (extra !== (row.extra_developers ?? 0)) {
        const plan = prices.find((p) => p.id === row.item_price_id);
        const dev = plan && developerPriceFor(prices, plan);
        if (!plan || (extra > 0 && !dev)) throw new Error(`no developer price for ${row.item_price_id}`);
        await updateDevelopers(env, row.subscription_id!, plan.id, dev ? { itemPriceId: dev.id, quantity: extra } : null);
        await env.DB.prepare("UPDATE org_billing SET extra_developers = ? WHERE org_id = ?").bind(extra, row.org_id).run();
        await audit(env.DB, row.org_id, null, "billing_developers_changed", `${row.extra_developers ?? 0} to ${extra} developers beyond the plan`);
        if (extra > (row.extra_developers ?? 0) && dev) await developersHeadsUp(env, row, developers, extra, dev, now);
        changed++;
      }
      await env.DB.prepare("UPDATE org_billing SET developers_synced_at = ? WHERE org_id = ?").bind(sqlTime(now), row.org_id).run();
    } catch (err) {
      console.error("developer count not synced", row.org_id, (err as Error).message);
    }
  }
  return changed;
}

/**
 * What a paid plan includes, in a line: "Includes 10 developers, then $10 a month for each one more, and 300 AI reviews
 * a month." The price per developer is Chargebee's, for the plan's first price; without one, only what is included.
 */
export function planAllowanceText(prices: PlanPrices | null, plan: PaidPlan): string {
  const l = PLAN_LIMITS[plan];
  const first = prices?.[plan][0];
  const dev = first && prices ? developerPriceFor(prices.developer, first) : undefined;
  const more = dev ? `, then ${priceLabel(dev)} for each one more` : "";
  return `Includes ${l.developers} developers${more}, and ${l.reviews.toLocaleString("en-US")} AI reviews a month.`;
}

type MailEnv = Pick<Env, "DB" | "APP_URL" | "RESEND_API_KEY" | "EMAIL_FROM">;

/** The verified addresses of an organization's Owners in Voxium: billing news goes to nobody else. */
export async function ownerEmails(db: D1Database, orgId: number): Promise<string[]> {
  const rows = await db
    .prepare(
      "SELECT DISTINCT u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? AND m.role = 'owner' AND m.state = 'active' AND u.email_verified = 1 AND u.email IS NOT NULL AND u.suspended_at IS NULL ORDER BY u.email LIMIT 20",
    )
    .bind(orgId)
    .all<{ email: string }>();
  return rows.results.map((r) => r.email);
}

/**
 * Email an organization's Owners once for `key`. The key is claimed first, so that two runs at once send it once;
 * when no Owner could be written to, it is let go again to be tried next time. True when it was sent now.
 */
async function mailOwners(env: MailEnv, orgId: number, key: string, subject: string, lines: string[]): Promise<boolean> {
  const to = await ownerEmails(env.DB, orgId);
  if (!to.length || !(await claimNotice(env.DB, key))) return false;
  const text = [...lines, "", `Plan and billing: ${env.APP_URL}/orgs/${orgId}/settings#billing`, "", "You get this email as an Owner of the organization in Voxium."].join("\n");
  let sent = 0;
  for (const address of to) if (await sendMail(env as Env, { to: address, subject, text })) sent++;
  if (!sent) await env.DB.prepare("DELETE FROM notify_sent WHERE key = ?").bind(key).run();
  return sent > 0;
}

const longDay = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const orgName = async (db: D1Database, orgId: number) => (await db.prepare("SELECT account_login FROM orgs WHERE id = ?").bind(orgId).first<{ account_login: string }>())?.account_login ?? `organization ${orgId}`;

/**
 * Before a bigger charge: the organization has more developers beyond its plan than it pays for now. Told once for
 * each new count in a term, before the renewal that charges it.
 */
export async function developersHeadsUp(env: MailEnv, row: BillingRow, developers: number, extra: number, dev: ItemPrice, now = new Date()): Promise<boolean> {
  const plan = row.plan!;
  const name = await orgName(env.DB, row.org_id);
  const when = row.term_end && Date.parse(row.term_end) > now.getTime() ? `from the renewal on ${longDay(row.term_end)}` : "from the next renewal";
  const each = priceLabel(dev);
  return mailOwners(env, row.org_id, `billing-developers:${row.org_id}:${extra}:${row.term_end ?? ""}`, `${name}: ${extra} developer${extra === 1 ? "" : "s"} beyond the ${PLAN_NAMES[plan]} plan`, [
    `${name} has ${developers} developers: people who opened a pull request or merge request Voxium checked in the last 30 days. The ${PLAN_NAMES[plan]} plan includes ${PLAN_LIMITS[plan].developers}.`,
    "",
    `So ${when}, ${extra} more developer${extra === 1 ? " is" : "s are"} charged at ${each} each. Nothing more is charged for the period already paid for. If fewer people open pull requests by then, the count goes down before the renewal.`,
    "",
    "Bots are not counted, and neither are people who only review. Write to us if the count looks wrong.",
  ]);
}

/**
 * When an organization has used 80% of the month's AI reviews, and when it has used them all. Each told once a month.
 * `used` counts the review that just ran.
 */
export async function reviewsHeadsUp(env: MailEnv, orgId: number, plan: Plan, used: number, limit: number, now = new Date()): Promise<boolean> {
  if (!Number.isFinite(limit) || used < Math.ceil(limit * 0.8)) return false;
  const month = now.toISOString().slice(0, 7);
  const monthName = now.toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
  const name = await orgName(env.DB, orgId);
  const all = used >= limit;
  const subject = all ? `${name}: the AI reviews of ${monthName} are used up` : `${name}: ${Math.floor((used / limit) * 100)}% of ${monthName}'s AI reviews used`;
  return mailOwners(env, orgId, `billing-reviews-${all ? 100 : 80}:${orgId}:${month}`, subject, [
    `${name} has used ${Math.min(used, limit).toLocaleString("en-US")} of the ${limit.toLocaleString("en-US")} AI reviews the ${PLAN_NAMES[plan]} plan includes in ${monthName}.`,
    "",
    all
      ? `The advisory review is paused until ${next}, and says so on each pull request. Checks, statuses and everything else go on as before.`
      : `When they are used up, the advisory review pauses until ${next}. Checks, statuses and everything else go on as before.`,
    "",
    plan === "team" ? "The Organization plan includes 1,500 a month. For more than that, write to us." : "For more reviews a month, write to us.",
  ]);
}
