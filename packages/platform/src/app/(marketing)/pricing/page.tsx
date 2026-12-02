import { currentUser } from "@/lib/auth";
import { Mail } from "@/components/site";
import { CtaBand, Faq, Icon, PageHero, SectionHead } from "@/components/marketing";
import { LEGAL } from "@/lib/legal";
import { planPrices, priceLabel } from "@/lib/billing";
import type { ItemPrice, PaidPlan } from "@/lib/chargebee";
import { getEnv } from "@/lib/env";

// The header shows who is signed in, so every page is rendered for its request.
import { pageMeta } from "@/lib/seo";
export const dynamic = "force-dynamic";

export const metadata = pageMeta({ title: "Pricing", description: "Voxium is free for solo developers and open source. Team and Organization plans add pull request checks on many repositories, organization rules, notifications and audit logs.", path: "/pricing", image: "pricing" });

const TIERS: Array<{ name: string; price: string; unit?: string; for: string; featured?: boolean; items: string[]; contact?: boolean; plan?: PaidPlan }> = [
  {
    name: "Free",
    price: "$0",
    unit: " / month",
    for: "For solo developers, and to try Voxium.",
    items: [
      "The CLI and the MCP server, for any repository, offline",
      "TypeScript, JavaScript, Vue, Python and Go",
      "init, check, generate and propose",
      "Agent rules for Claude Code, Cursor and AGENTS.md",
      "The platform for public repositories, or one private one",
    ],
  },
  {
    name: "Team",
    price: "Soon",
    for: "For teams that ship with agents.",
    featured: true,
    contact: true,
    plan: "team",
    items: [
      "Private repositories and GitLab projects without a limit",
      "Inference with a visual review editor and templates",
      "Pull request checks, status and comments",
      "Proposals approved in Voxium, and a decision log",
      "Drift history, the diagram and regenerated agent files",
      "Advisory AI review of pull requests, if you turn it on",
      "Slack notifications and a weekly email",
      "The hosted MCP server for cloud agents",
    ],
  },
  {
    name: "Organization",
    price: "Soon",
    for: "For organizations with many repositories.",
    contact: true,
    plan: "org",
    items: [
      "Everything in Team",
      "Organization rule sets for every repository",
      "Per-repository overrides that expire",
      "An overview across repositories",
      "The audit log, with CSV and JSON export",
    ],
  },
];

const FAQ: Array<[string, string]> = [
  ["Do I need the platform to enforce the rules?", "No. The rules live in your repository, and the CLI checks them in CI or before a commit without Voxium's servers."],
  ["What does the platform add?", "Setup from the browser, checks and comments on every pull request, approvals that agents cannot give, history, the diagram and rules for the whole organization."],
  ["Is my code stored on any plan?", "No. On every plan Voxium keeps analysis results only, never the contents of a file."],
  ["What does the advisory review send?", "Nothing unless you turn it on for a repository. Then each pull request's diff goes to Anthropic for the review. The findings go to the pull request, and Voxium keeps neither."],
];

const FAQ_SOON: Array<[string, string]> = [["When will Team and Organization prices be announced?", "Plans and prices are not final yet. Write to us and we will tell you where things stand."]];

const FAQ_BILLING: Array<[string, string]> = [
  ["Who pays, and for what?", "An organization or workspace subscribes once, for a flat price, monthly or yearly. There is no charge per person or per repository."],
  ["How do I pay?", "An Owner chooses a plan on the organization's settings page and pays by card in Chargebee's checkout. Voxium never sees the card. Invoices are in the billing portal."],
  ["Can I cancel?", "Yes, any time, in the billing portal. The plan stays until the end of the period you paid for, and is not renewed. The current period is not refunded, except where the law requires it."],
  ["What happens when an organization goes back to Free?", "Nothing set up stops working: repositories Voxium checks keep their checks, and rule sets, tokens and Slack stay. Only new private repositories, and turning on Team features, wait for a plan."],
];

/** The plan's monthly price as the headline, and the others as a line under it. */
function headline(prices: ItemPrice[]): { price: string; unit: string; more: string } | null {
  if (!prices.length) return null;
  const first = prices[0];
  const [amount, ...rest] = priceLabel(first).split(" ");
  return { price: amount, unit: ` ${rest.join(" ").replace(/^a /, "/ ")}`, more: prices.slice(1).map((p) => `or ${priceLabel(p)}`).join(", ") };
}

export default async function Pricing() {
  const signedIn = Boolean(await currentUser().catch(() => null));
  const prices = await planPrices(getEnv());
  const faq = [...FAQ, ...(prices ? FAQ_BILLING : FAQ_SOON)];
  return (
    <>
      <PageHero
        label="Pricing"
        title={
          <>
            Free on one repository. <span className="soft-text">Plans for every team.</span>
          </>
        }
        sub="The CLI and the MCP server work on any repository without the platform. The platform adds the GitHub App, approvals, history and organization rules."
      >
        <div className="mk-notice">
          <Icon name="spark" size={18} />
          <p>
            {prices
              ? "One flat price for the whole organization, monthly or yearly. Cancel any time; anything you set up keeps working on Free."
              : "Plans and prices are not final yet. Get in touch and we will tell you where things stand."}
          </p>
        </div>
      </PageHero>

      <section className="mk-section" style={{ paddingTop: 20 }}>
        <div className="mk-wrap">
          <div className="mk-plans">
            {TIERS.map((t) => {
              const live = t.plan && prices ? headline(prices[t.plan]) : null;
              return (
              <article key={t.name} className={`mk-plan${t.featured ? " featured" : ""}`} data-reveal>
                <h3>
                  {t.name} {t.featured && <span className="tag">Most teams</span>}
                </h3>
                <p className="price">
                  {live?.price ?? t.price}
                  {(live?.unit ?? t.unit) && <span>{live?.unit ?? t.unit}</span>}
                </p>
                {live?.more && <p className="more">{live.more}</p>}
                <p className="for">{t.for}</p>
                <ul>
                  {t.items.map((i) => (
                    <li key={i}>{i}</li>
                  ))}
                </ul>
                {live && t.plan ? (
                  <a className={`mk-btn ${t.featured ? "mk-btn-light" : "mk-btn-dark"}`} href={signedIn ? `/billing?plan=${t.plan}` : `/signup`}>
                    Choose {t.name}
                  </a>
                ) : t.contact ? (
                  <a className={`mk-btn ${t.featured ? "mk-btn-light" : "mk-btn-dark"}`} href="#contact">
                    Talk to us
                  </a>
                ) : (
                  <a className="mk-btn mk-btn-dark" href={signedIn ? "/dashboard" : "/signup"}>
                    {signedIn ? "Open dashboard" : "Start free"}
                  </a>
                )}
              </article>
              );
            })}
          </div>
        </div>
      </section>

      <section className="mk-section" id="contact">
        <div className="mk-wrap">
          <div className="mk-faq-layout">
            <aside className="mk-ask-card" data-reveal>
              <h3>Talk to us</h3>
              <p>Tell us about your repositories and your agents. We will help you find where to start.</p>
              <p className="mk-mail">
                <Mail value={LEGAL.salesEmail} />
              </p>
            </aside>
            <div>
              <SectionHead n="01" label="Questions" title="What teams ask about plans." />
              <Faq items={faq} />
            </div>
          </div>
        </div>
      </section>

      <CtaBand signedIn={signedIn} />
    </>
  );
}
