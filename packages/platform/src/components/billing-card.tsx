import { PLAN_NAMES, priceLabel, type BillingRow } from "@/lib/billing";
import type { ItemPrice, PaidPlan } from "@/lib/chargebee";

const STATUS: Record<string, string> = {
  active: "Active",
  in_trial: "In trial",
  non_renewing: "Cancelled, ends at the end of the term",
  paused: "Paused",
  cancelled: "Cancelled",
  future: "Starts later",
  deleted: "Ended",
};

const PLAN_TEXT: Record<PaidPlan, string> = {
  team: "Private repositories without a limit, the advisory review, Slack, and the hosted MCP server.",
  org: "Everything in Team, organization rule sets, and the system map of your services.",
};

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : null);

/**
 * An organization's plan, and for an Owner the plans to choose and a link to Chargebee's portal. Every button posts to
 * Voxium, which talks to Chargebee on the server.
 */
export function BillingCard({
  orgId,
  owner,
  billing,
  prices,
}: {
  orgId: number;
  owner: boolean;
  billing: BillingRow | null;
  prices: Record<PaidPlan, ItemPrice[]> | null;
}) {
  const plan = billing?.plan ?? "free";
  const ends = day(billing?.term_end ?? null);
  const action = `/api/orgs/${orgId}/billing`;
  return (
    <section className="card settings-card" id="billing">
      <div className="row">
        <h3>Plan</h3>
        <span className={`badge ${plan === "free" ? "" : "ok"}`}>{PLAN_NAMES[plan]}</span>
      </div>
      {billing?.plan ? (
        <dl className="kv">
          <dt>Status</dt>
          <dd>{STATUS[billing.status ?? ""] ?? billing.status}</dd>
          {ends && (
            <>
              <dt>{billing.status === "non_renewing" ? "Ends on" : "Renews on"}</dt>
              <dd>{ends}</dd>
            </>
          )}
        </dl>
      ) : (
        <p className="muted small">
          The free plan checks public repositories and one private repository or GitLab project. Team adds the rest; anything set up already keeps
          working.
        </p>
      )}
      {!prices ? (
        <p className="muted small">Plans cannot be shown right now. Try again in a minute.</p>
      ) : (
        <div className="plan-choices">
          {(["team", "org"] as PaidPlan[]).map((p) => (
            <div key={p} className={`plan-choice${billing?.plan === p ? " current" : ""}`}>
              <strong>{PLAN_NAMES[p]}</strong>
              <p className="muted small">{PLAN_TEXT[p]}</p>
              {owner ? (
                <div className="form-actions">
                  {prices[p].map((price) => (
                    <form key={price.id} method="post" action={action}>
                      <input type="hidden" name="action" value="checkout" />
                      <input type="hidden" name="price" value={price.id} />
                      <button type="submit" className={billing?.item_price_id === price.id ? "secondary" : ""} disabled={billing?.item_price_id === price.id && !!billing?.plan}>
                        {billing?.item_price_id === price.id && billing?.plan ? `Current: ${priceLabel(price)}` : priceLabel(price)}
                      </button>
                    </form>
                  ))}
                </div>
              ) : (
                <p className="small">{prices[p].map(priceLabel).join(" or ")}</p>
              )}
            </div>
          ))}
        </div>
      )}
      {owner && billing && (
        <form method="post" action={action} className="form-actions">
          <input type="hidden" name="action" value="portal" />
          <button type="submit" className="secondary">
            Manage billing, invoices and cancellation
          </button>
        </form>
      )}
      <p className="muted small">
        {owner
          ? "Payments are taken by Chargebee, Voxium's billing provider. Voxium never sees your card. Plans renew until you cancel."
          : "Only an Owner of the organization can change its plan."}
      </p>
    </section>
  );
}
