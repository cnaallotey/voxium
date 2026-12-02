import { NextResponse, type NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { orgIdOfCustomer, syncSubscription } from "@/lib/billing";
import { chargebeeOn, retrieveHostedPage } from "@/lib/chargebee";
import { getEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

/**
 * Where Chargebee's checkout sends the Owner back. The plan is taken from Chargebee, never from the address, so this only
 * brings it in step sooner than the webhook does.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const env = getEnv();
  const orgId = Number((await params).id);
  const page = (query = "") => NextResponse.redirect(new URL(`/orgs/${orgId}/settings${query}#billing`, env.APP_URL), 303);
  const hostedId = req.nextUrl.searchParams.get("id") ?? "";
  if (!Number.isInteger(orgId) || !chargebeeOn(env) || !(await currentUser())) return page();
  if (req.nextUrl.searchParams.get("state") !== "succeeded" || !/^[A-Za-z0-9_-]{1,100}$/.test(hostedId)) return page();
  try {
    const hosted = await retrieveHostedPage(env, hostedId);
    const sub = hosted.content?.subscription;
    if (hosted.state !== "succeeded" || !sub || orgIdOfCustomer(sub.customer_id) !== orgId) return page();
    await syncSubscription(env, sub.id);
    return page("?subscribed=1");
  } catch (err) {
    // The webhook brings the plan in step anyway.
    console.error("checkout return could not be read", (err as Error).message);
    return page("?subscribed=1");
  }
}
