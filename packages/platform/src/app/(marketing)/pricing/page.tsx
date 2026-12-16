import { currentUser } from "@/lib/auth";
import { Mail } from "@/components/site";
import { CtaBand, Faq, Icon, PageHero, SectionHead } from "@/components/marketing";
import { FeltScene } from "@/components/felt";
import { JungleCanopy, JungleDefs, JungleHead } from "@/components/jungle";
import { LEGAL } from "@/lib/legal";
import { PLAN_LIMITS, planAllowanceText, planPrices, priceHeadline } from "@/lib/billing";
import type { ItemPrice, PaidPlan } from "@/lib/chargebee";
import "../home.css";
import "./pricing.css";
import { getEnv } from "@/lib/env";

// The header shows who is signed in, so every page is rendered for its request.
import { pageMeta } from "@/lib/seo";
export const dynamic = "force-dynamic";

export const metadata = pageMeta({ title: "Pricing", description: "Voxium is free on public repositories and one private one. Team, for up to 10 developers, adds private repositories without a limit, the advisory review, answers about your architecture, Slack, Teams and Discord, webhooks and an API, Jira and Linear tickets and the hosted MCP server; Organization, for up to 25, adds organization rule sets, the system map and single sign-on. Enterprise is by contract.", path: "/pricing", image: "pricing" });

const TIERS: Array<{ name: string; price: string; unit?: string; for: string; featured?: boolean; items: string[]; contact?: boolean; plan?: PaidPlan }> = [
  {
    name: "Free",
    price: "$0",
    unit: " / month",
    for: "For solo developers, open source, and trying Voxium.",
    items: [
      "The CLI, the MCP server and the VS Code and JetBrains plugins, on any repository, offline",
      "The platform on public repositories, and one private repository, GitLab project or Bitbucket repository",
      "Setup from the browser, with a visual review of the draft",
      "Pull request checks, statuses and comments on the line",
      "Proposals approved in Voxium, drawn on the map or in a form, and a decision log",
      "Owners for each module, and Team Leaders by repository",
      "Drift history, the diagram and the audit log",
      "The Coding agents report",
      "The architecture health score, with a README badge if you turn it on",
      "Whether one module may import another, answered by the check on the Ask page",
    ],
  },
  {
    name: "Team",
    price: "Soon",
    for: "For teams that ship with agents. Up to 10 developers.",
    featured: true,
    contact: true,
    plan: "team",
    items: [
      "Everything in Free",
      "Private repositories, GitLab projects and Bitbucket repositories without a limit",
      "Advisory AI review of pull requests, if you turn it on: 300 a month",
      "Debt paid down with AI, in a pull request Voxium checks first",
      "Questions about your architecture answered in words, with links to their sources",
      "Slack, Microsoft Teams and Discord notifications",
      "Signed webhooks and a read-only API",
      "Jira and Linear tickets for known issues and approved changes",
      "The hosted MCP server for cloud agents",
    ],
  },
  {
    name: "Organization",
    price: "Soon",
    for: "For organizations with many repositories and services. Up to 25 developers.",
    contact: true,
    plan: "org",
    items: [
      "Everything in Team",
      "1,500 AI reviews a month",
      "Organization rule sets for every repository, with overrides that expire",
      "The system map: API contracts across repositories",
      "Who owns each table, topic and bucket",
      "Calls between services kept to the map",
      "Single sign-on with your own OpenID Connect provider",
    ],
  },
];

type Has = boolean | string;
const COMPARE: Array<[string, Has, Has, Has]> = [
  ["The CLI, the MCP server and the VS Code and JetBrains plugins, offline", true, true, true],
  ["Public repositories", true, true, true],
  ["Private repositories, GitLab projects and Bitbucket repositories", "1", "No limit", "No limit"],
  ["Developers included", "No limit", `${PLAN_LIMITS.team.developers}`, `${PLAN_LIMITS.org.developers}`],
  ["Setup, pull request checks and comments", true, true, true],
  ["Proposals, approvals and the decision log", true, true, true],
  ["Changing the rules on the map", true, true, true],
  ["Module owners and Team Leaders by repository", true, true, true],
  ["Drift history, the diagram, the overview and the audit log", true, true, true],
  ["The Coding agents report", true, true, true],
  ["The architecture health score and its README badge", true, true, true],
  ["Ask whether one module may import another", true, true, true],
  ["The weekly email", true, true, true],
  ["Advisory AI reviews of pull requests, a month", false, PLAN_LIMITS.team.reviews.toLocaleString("en-US"), PLAN_LIMITS.org.reviews.toLocaleString("en-US")],
  ["Debt paid down with AI, counted as AI reviews", false, true, true],
  ["Questions answered in words, counted as AI reviews", false, true, true],
  ["Slack, Microsoft Teams and Discord notifications", false, true, true],
  ["Signed webhooks and the read-only API", false, true, true],
  ["Jira and Linear tickets, resolved when the debt is paid", false, true, true],
  ["The hosted MCP server for cloud agents", false, true, true],
  ["Organization rule sets", false, false, true],
  ["Single sign-on (OpenID Connect)", false, false, true],
  ["The system map: contracts, data ownership and calls between services", false, false, true],
];

function Cell({ has, label, us }: { has: Has; label: string; us?: boolean }) {
  return (
    <td data-label={label} className={us ? "us" : undefined}>
      {typeof has === "string" ? (
        has
      ) : (
        <span className={`mk-cmp-mark ${has ? "yes" : "no"}`}>
          <Icon name={has ? "check" : "x"} size={14} />
          <span className="mk-visually-hidden">{has ? "Included" : "Not included"}</span>
        </span>
      )}
    </td>
  );
}

/** How many months a yearly price saves against twelve monthly ones, when it saves at least one. */
function yearlySaving(prices: ItemPrice[]): number {
  const month = prices.find((p) => p.period_unit === "month" && (p.period ?? 1) === 1);
  const year = prices.find((p) => p.period_unit === "year" && (p.period ?? 1) === 1);
  if (!month?.price || !year?.price || month.currency_code !== year.currency_code) return 0;
  return Math.floor((month.price * 12 - year.price) / month.price);
}

const FAQ: Array<[string, string]> = [
  ["Do I need the platform to enforce the rules?", "No. The rules live in your repository, and the CLI checks them in CI or before a commit without Voxium's servers."],
  ["What does the platform add?", "Setup from the browser, checks and comments on every pull request, approvals that agents cannot give, history, the diagram and rules for the whole organization."],
  ["Is my code stored on any plan?", "No. On every plan Voxium keeps analysis results only, never the contents of a file."],
  ["What does the advisory review send?", "Nothing unless you turn it on for a repository. Then each pull request's diff goes to Anthropic for the review. The findings go to the pull request, and Voxium keeps neither."],
  ["Which single sign-on providers work?", "Any standard OpenID Connect provider, such as Okta, Microsoft Entra ID, Google Workspace or Auth0. SAML is not supported."],
];

const FAQ_SOON: Array<[string, string]> = [["When will Team and Organization prices be announced?", "Plans and prices are not final yet. Write to us and we will tell you where things stand."]];

const FAQ_BILLING: Array<[string, string]> = [
  ["Who pays, and for what?", "An organization or workspace subscribes once, monthly or yearly. Team includes 10 developers and Organization 25; each developer beyond that is charged per developer. There is no charge per repository."],
  ["Who counts as a developer?", "Anyone who opened a pull request or merge request that Voxium checked for the organization in the last 30 days. Bots are not counted, and neither are people who only review or read. Voxium counts once a day, and a change in the count is charged from the next renewal, never for the past. When the count goes up, the organization's Owners get an email first."],
  ["What happens when the AI reviews of a month are used up?", "Owners get an email at 80% and again when they are used up. The advisory review, debt paydown and answers in words on the Ask page then pause until the first of the next month, and say so. Checks, statuses and everything else go on as before. Need more? Write to us."],
  ["How do I pay?", "An Owner chooses a plan on the organization's settings page and pays by card in Chargebee's checkout. Voxium never sees the card. Invoices are in the billing portal."],
  ["Can I cancel?", "Yes, any time, in the billing portal. The plan stays until the end of the period you paid for, and is not renewed. The current period is not refunded, except where the law requires it."],
  ["Is there a free trial?", "The Free plan is the trial: set up a public repository and one private one, with checks, proposals and history, for as long as you like. No card needed."],
  ["Can I change plan, or pay yearly instead?", "Yes. An Owner chooses another plan or period on the organization's settings page, and Chargebee's checkout shows what you will pay before you confirm."],
  ["What happens when an organization goes back to Free?", "Nothing set up stops working: repositories Voxium checks keep their checks, and rule sets, the system map, tokens, notifications, webhooks, Jira and Linear stay. Only new private repositories, and turning on paid features, wait for a plan."],
];

export default async function Pricing() {
  const signedIn = Boolean(await currentUser().catch(() => null));
  const prices = await planPrices(getEnv());
  const faq = [...FAQ, ...(prices ? FAQ_BILLING : FAQ_SOON)];
  return (
    <>
      <JungleDefs />
      <PageHero
        label="Pricing"
        scene={<FeltScene name="pricing" set="jungle" cast={["loop", "tag", "vox", "bit"]} className="mk-page-scene" />}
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
              ? "One price for the whole organization, with developers included, monthly or yearly. Cancel any time; anything you set up keeps working on Free."
              : "Plans and prices are not final yet. Get in touch and we will tell you where things stand."}
          </p>
        </div>
      </PageHero>

      <section className="mk-section" style={{ paddingTop: 20 }}>
        <div className="mk-wrap">
          <div className="mk-plans">
            {TIERS.map((t) => {
              const live = t.plan && prices ? priceHeadline(prices[t.plan]) : null;
              return (
              <article key={t.name} className={`mk-plan${t.featured ? " featured" : ""}`} data-reveal>
                <h3>
                  {t.name} {t.featured && <span className="tag">Most teams</span>}
                </h3>
                <p className="price">
                  {live?.price ?? t.price}
                  {(live?.unit ?? t.unit) && <span>{live?.unit ?? t.unit}</span>}
                </p>
                {live?.more && (
                  <p className="more">
                    {live.more}
                    {t.plan && prices && yearlySaving(prices[t.plan]) > 0 && ` (${yearlySaving(prices[t.plan])} months free)`}
                  </p>
                )}
                {live && t.plan && <p className="more">{planAllowanceText(prices, t.plan)}</p>}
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
          <article className="mk-plan mk-plan-wide" data-reveal>
            <div>
              <h3>Enterprise</h3>
              <p className="for">
                For companies that need a contract, invoices instead of a card, more developers or AI reviews than Organization includes, a security review, or to talk about
                single sign-on and running Voxium on their own infrastructure.
              </p>
            </div>
            <a className="mk-btn mk-btn-dark" href="#contact">
              Talk to us
            </a>
          </article>
        </div>
      </section>

      <section className="mk-section" id="compare">
        <JungleCanopy seed={51} fly />
        <div className="mk-wrap">
          <JungleHead left="a" right="c" fly="right">
            <SectionHead n="01" label="Compare plans" title="What each plan adds." sub="Every plan checks the same rules the same way; plans decide how many private repositories, and which features, an organization can turn on." center />
          </JungleHead>
          <div className="mk-cmp mk-plans-cmp" data-reveal aria-label="Plans compared">
            <table>
              <thead>
                <tr>
                  <th scope="col">
                    <span className="mk-visually-hidden">Feature</span>
                  </th>
                  <th scope="col">Free</th>
                  <th scope="col" className="us">
                    Team
                  </th>
                  <th scope="col">Organization</th>
                </tr>
              </thead>
              <tbody>
                {COMPARE.map(([row, free, team, org]) => (
                  <tr key={row}>
                    <th scope="row">{row}</th>
                    <Cell has={free} label="Free" />
                    <Cell has={team} label="Team" us />
                    <Cell has={org} label="Organization" />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="mk-section" id="contact">
        <JungleCanopy seed={52} sparse narrow dart />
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
              <SectionHead n="02" label="Questions" title="What teams ask about plans." />
              <Faq items={faq} />
            </div>
          </div>
        </div>
      </section>

      <CtaBand signedIn={signedIn} jungle />
    </>
  );
}
