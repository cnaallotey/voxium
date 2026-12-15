import { notFound, redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { orgAnalytics, TREND_DAYS } from "@/lib/analytics";
import { openMemberOrg } from "@/lib/open-org";
import { getOrg, getRole } from "@/lib/store";
import { SERIES } from "@/components/chart-colors";
import { LineChart, RankBars, StackedBars } from "@/components/charts";
import { Empty, OrgTabs, PageHeader } from "@/components/ui";
import { HintStat } from "@/components/hint-stat";

export const dynamic = "force-dynamic";

const pct = (n: number) => `${Math.round(n * 100)}%`;

/**
 * How the architecture holds up across an organization: debt and new violations over time, how checks go, which rules
 * and modules carry the most, how proposals are decided, and whether agents look at the rules. For everyone with a
 * role, from the repositories they can open.
 */
export default async function AnalyticsPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/signin");
  const env = getEnv();
  const org = await getOrg(env.DB, Number((await params).id));
  const role = org && (await getRole(env.DB, user.id, org.id));
  if (!org || !role) notFound();
  // GitLab projects and Bitbucket repositories belong to the whole organization: they count only for someone GitHub confirms is one of its people.
  const member = await openMemberOrg(org.id);
  const a = await orgAnalytics(env.DB, user.id, org.id, new Date(), { hosts: member !== null });
  const decided = a.proposals.merged + a.proposals.rejected;

  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [org.account_login, `/orgs/${org.id}/overview`], ["Insights"]]}
        title="Insights"
        lead={`How well ${org.account_login} keeps to its architecture rules, across the ${a.sources} ${a.sources === 1 ? "repository" : "repositories"} you can open.`}
      />
      <OrgTabs id={org.id} current="analytics" role={role} />
      {a.sources === 0 ? (
        <Empty>
          No insights yet. They start once a repository you can open is set up and its main branch has been checked.{" "}
          <a href={`/orgs/${org.id}/overview`}>See your repositories</a>
        </Empty>
      ) : (
        <>
          <div className="stats">
            <HintStat label="New rule breaks" value={a.now.fresh} tone={a.now.fresh ? "bad" : "ok"} hint="On the main branches now. These should be fixed." />
            <HintStat label="Known issues" value={a.now.debt} hint="Problems that were there before. They don't block anyone." />
            <HintStat label="Checks passed, last 30 days" value={a.passRate30 === null ? "None yet" : pct(a.passRate30)} hint="Share of pull and merge requests that passed the Voxium check." />
            <HintStat label="Coding agents that checked the rules, last 30 days" value={a.agents.sessions ? pct(a.agents.checked / a.agents.sessions) : "None reported"} hint="Share of agent sessions that looked at the rules." />
            <HintStat label="Exceptions ending, next 14 days" value={a.expiring} tone={a.expiring ? "bad" : undefined} hint="An exception switches a rule off for some files until a date." />
          </div>

          <section className="card viz-card">
            <h2>Known issues and new rule breaks, last {TREND_DAYS} days</h2>
            <p className="muted small">All main branches added together. Fewer known issues means they are being fixed.</p>
            <LineChart
              label={`Known issues and new rule breaks over the last ${TREND_DAYS} days`}
              days={a.trend.map((t) => t.day)}
              series={[
                { name: "Known issues", color: SERIES.calm, values: a.trend.map((t) => t.debt) },
                { name: "New rule breaks", color: SERIES.alert, values: a.trend.map((t) => t.fresh) },
              ]}
            />
          </section>

          <section className="card viz-card">
            <h2>Checks each week</h2>
            <p className="muted small">
              {a.checks30} pull and merge requests checked in the last 30 days. A failed check blocks the merge until it is fixed.
            </p>
            <StackedBars
              label="Checks each week, passed and failed"
              labels={a.weeks.map((w) => w.week)}
              series={[
                { name: "Passed", color: SERIES.calm, values: a.weeks.map((w) => w.passed) },
                { name: "Failed", color: SERIES.alert, values: a.weeks.map((w) => w.failed) },
              ]}
            />
          </section>

          <div className="viz-grid-2">
            <section className="card viz-card">
              <h2>Rules broken most often</h2>
              <p className="muted small">Known issues and new rule breaks on the main branches now.</p>
              <RankBars unit="rule breaks" items={a.rules.map((r) => ({ name: r.id, value: r.violations, note: `in ${r.sources} ${r.sources === 1 ? "repository" : "repositories"}` }))} />
            </section>
            <section className="card viz-card">
              <h2>Areas of code (modules) with the most known issues</h2>
              <p className="muted small">Fixing these helps the most.</p>
              <RankBars unit="known issues" items={a.modules.map((m) => ({ name: m.name, value: m.debt }))} />
            </section>
          </div>

          <div className="viz-grid-2">
            <section className="card viz-card">
              <h2>Rule breaks by repository</h2>
              <p className="muted small">Known issues plus new rule breaks.</p>
              <RankBars unit="rule breaks" color={SERIES.calm} items={a.bySource.map((s) => ({ name: s.name, value: s.debt + s.fresh, href: s.href, note: `${s.fresh} new` }))} />
            </section>
            <section className="card viz-card">
              <h2>Change requests, last {TREND_DAYS} days</h2>
              <p className="muted small">Requests to change the rules.</p>
              <dl className="kv">
                <dt>Waiting for a decision</dt>
                <dd>{a.proposals.pending}</dd>
                <dt>Pull request opened</dt>
                <dd>{a.proposals.open}</dd>
                <dt>Accepted</dt>
                <dd>{a.proposals.merged}</dd>
                <dt>Rejected</dt>
                <dd>{a.proposals.rejected}</dd>
              </dl>
              {decided > 0 && <p className="muted small">{pct(a.proposals.merged / decided)} of decided requests were accepted.</p>}
            </section>
          </div>
        </>
      )}
    </>
  );
}
