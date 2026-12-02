import { NextResponse, type NextRequest } from "next/server";
import { activeDevelopers, customerIdFor, extraDevelopers, getBilling, planOfItem } from "@/lib/billing";
import { chargebeeOn, checkoutExisting, checkoutNew, developerPriceFor, listPlanPrices, portalSession } from "@/lib/chargebee";
import { getEnv } from "@/lib/env";
import { openOwnedOrg } from "@/lib/open-org";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";
import { audit } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * An Owner, confirmed with GitHub now, subscribes the organization to a plan price through Chargebee's hosted checkout,
 * or opens Chargebee's customer portal. Every call to Chargebee is made here, on the server, with the site's API key.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const env = getEnv();
  const back = (path: string, error?: string) => {
    const url = new URL(path, env.APP_URL);
    if (error) url.searchParams.set("error", error);
    return NextResponse.redirect(url, 303);
  };
  if (!fromThisSite(req, env.APP_URL)) return back("/dashboard", "That request did not come from Voxium.");
  const id = (await params).id;
  const open = await openOwnedOrg(id);
  if (!open) return back("/dashboard", "Only an Owner of the organization can manage its plan.");
  const { org, user } = open;
  const page = `/orgs/${org.id}/settings#billing`;
  if (!chargebeeOn(env)) return back(page, "Billing is not set up on this Voxium.");
  const fields = await readForm(req);
  if (!fields) return back(page, "The form was too large or not sent from Voxium.");
  const value = (k: string) => fields.find(([key]) => key === k)?.[1] ?? "";
  const action = value("action");
  const billing = await getBilling(env.DB, org.id);

  try {
    if (action === "checkout") {
      const prices = await listPlanPrices(env);
      const price = prices.find((p) => p.id === value("price"));
      const plan = price && planOfItem(price.item_id);
      if (!price || !plan) return back(page, "That plan is not on offer.");
      // Developers beyond those the plan includes are in the checkout, so the Owner sees the whole price before paying.
      const extra = extraDevelopers(plan, await activeDevelopers(env.DB, org.id));
      const dev = developerPriceFor(prices, price);
      if (extra > 0 && !dev) return back(page, "Pricing per developer is not set up in Chargebee for that plan yet. Write to us.");
      const extraItem = extra > 0 && dev ? { itemPriceId: dev.id, quantity: extra } : null;
      if (billing?.plan && billing.item_price_id === price.id) return back(page, "The organization is on that plan already.");
      const redirectUrl = `${env.APP_URL}/api/orgs/${org.id}/billing/return`;
      const cancelUrl = `${env.APP_URL}${page}`;
      const url =
        billing?.plan && billing.subscription_id
          ? await checkoutExisting(env, { subscriptionId: billing.subscription_id, itemPriceId: price.id, extra: extraItem, redirectUrl, cancelUrl })
          : await checkoutNew(env, {
              customerId: billing?.customer_id ?? customerIdFor(org.id),
              email: user.email_verified ? user.email : null,
              company: org.account_login,
              itemPriceId: price.id,
              extra: extraItem,
              redirectUrl,
              cancelUrl,
            });
      await audit(env.DB, org.id, user.id, "billing_checkout_started", price.id);
      return NextResponse.redirect(url, 303);
    }
    if (action === "portal") {
      if (!billing) return back(page, "The organization has no billing account yet. Choose a plan first.");
      return NextResponse.redirect(await portalSession(env, billing.customer_id, `${env.APP_URL}${page}`), 303);
    }
  } catch (err) {
    console.error("chargebee call failed", org.account_login, action, (err as Error).message);
    return back(page, "Chargebee could not be reached, or refused the request. Try again in a minute.");
  }
  return back(page, "Unknown action.");
}
