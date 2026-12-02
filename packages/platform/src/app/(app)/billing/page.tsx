import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { getBilling, PLAN_NAMES, planAllowanceText, planPrices, priceLabel } from "@/lib/billing";
import { chargebeeOn, type PaidPlan } from "@/lib/chargebee";
import { getEnv } from "@/lib/env";
import { listOrgsForUser } from "@/lib/store";
import { Empty, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";

/**
 * From the pricing page: the organizations you own, to choose which one subscribes. Choosing posts to Voxium, which
 * asks GitHub again that you are its Owner and then opens Chargebee's checkout.
 */
export default async function BillingPage({ searchParams }: { searchParams?: Promise<{ plan?: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/signin");
  const env = getEnv();
  if (!chargebeeOn(env)) redirect("/pricing");
  const asked = (await searchParams)?.plan;
  const plan: PaidPlan = asked === "org" ? "org" : "team";
  const all = await planPrices(env);
  const prices = all?.[plan] ?? [];
  const owned = (await listOrgsForUser(env.DB, user.id)).filter((o) => o.role === "owner");
  const plans = await Promise.all(owned.map(async (o) => (await getBilling(env.DB, o.id))?.plan ?? "free"));

  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], ["Choose a plan"]]}
        title={`The ${PLAN_NAMES[plan]} plan`}
        lead={`${planAllowanceText(all, plan)} Choose the organization that subscribes. You pay in Chargebee's checkout, which shows the whole price first, and can cancel any time in the billing portal.`}
      />
      {!prices.length ? (
        <Empty>Plans cannot be shown right now. Try again in a minute, or write to us from the pricing page.</Empty>
      ) : !owned.length ? (
        <Empty>
          You do not own an organization in Voxium yet. An Owner subscribes for the whole organization. <a href="/onboarding">Connect GitHub or create a workspace</a> first, or ask an Owner of
          yours to subscribe.
        </Empty>
      ) : (
        <div className="plan-choices">
          {owned.map((o, i) => (
            <div key={o.id} className={`plan-choice${plans[i] === plan ? " current" : ""}`}>
              <strong>{o.account_login}</strong>
              <p className="muted small">Now on {PLAN_NAMES[plans[i]]}.</p>
              <div className="form-actions">
                {prices.map((p) => (
                  <form key={p.id} method="post" action={`/api/orgs/${o.id}/billing`}>
                    <input type="hidden" name="action" value="checkout" />
                    <input type="hidden" name="price" value={p.id} />
                    <button type="submit">{priceLabel(p)}</button>
                  </form>
                ))}
                <a className="btn secondary" href={`/orgs/${o.id}/settings#billing`}>
                  Settings
                </a>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
