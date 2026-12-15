import { notFound, redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { changeText, orgScore } from "@/lib/health";
import { orgPart, repoHealth } from "@/lib/health-store";
import { snapshotData } from "@/lib/snapshot-view";
import { getOrg, getRole, lastCheckAt, listReposForUser, newestSnapshots } from "@/lib/store";
import { Empty, Notice, OrgTabs, PageHeader, TableWrap } from "@/components/ui";
import { ScoreCell } from "@/components/health";
import { HintStat } from "@/components/hint-stat";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
}

/** Exceptions that run out within this many days are shown as expiring. */
const EXPIRING_DAYS = 14;

/** A repository's setup state, in words. */
const STATUS: Record<string, { label: string; tone: string }> = {
  active: { label: "Protected", tone: "ok" },
  setup_pr_open: { label: "Setting up", tone: "warn" },
  connected: { label: "Not set up", tone: "" },
};

/**
 * The health score, debt, exceptions and the last check of each repo of an organization that the person can open. Only the repos they
 * have access to are read. The organization's score is made of those alone and says so, so a repo they cannot open leaves
 * no trace here.
 */
export default async function OverviewPage({ params }: Props) {
  const user = await currentUser();
  if (!user) redirect("/signin");
  const env = getEnv();
  const org = await getOrg(env.DB, Number((await params).id));
  const role = org && (await getRole(env.DB, user.id, org.id));
  if (!org || !role) notFound();
  const repos = await listReposForUser(env.DB, user.id, org.id);
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const soon = new Date(now.getTime() + EXPIRING_DAYS * 86_400_000).toISOString().slice(0, 10);

  const rows = await Promise.all(
    repos.map(async (repo) => {
      const newest = await newestSnapshots(env.DB, repo.id);
      const row = newest.complete ?? newest.any;
      const data = snapshotData(row);
      const exceptions = data?.exceptions ?? [];
      return {
        repo,
        row,
        expired: exceptions.filter((e) => e.expires < today).length,
        expiring: exceptions.filter((e) => e.expires >= today && e.expires <= soon).length,
        checked: await lastCheckAt(env.DB, repo.id),
      };
    }),
  );

  const healths = await repoHealth(env.DB, repos.map((r) => r.id), now);
  const overall = orgScore(repos.map((r) => orgPart(healths.get(r.id))));
  // Lowest score first, as that is where a fix counts most; those without one last, by name.
  const rank = (id: number) => {
    const h = healths.get(id)?.health;
    return h?.ok ? h.score : 101;
  };
  rows.sort((a, b) => rank(a.repo.id) - rank(b.repo.id));

  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const withNew = rows.filter((r) => r.row?.complete === 1 && r.row.new_count > 0).length;
  const withExpired = rows.filter((r) => r.expired > 0).length;
  const withExpiring = rows.filter((r) => r.expiring > 0).length;
  const notSetUp = rows.filter((r) => r.repo.status !== "active").length;
  const attention = [
    withNew && `${plural(withNew, "repository has", "repositories have")} new rule breaks`,
    withExpired && `${plural(withExpired, "repository has", "repositories have")} expired exceptions`,
    withExpiring && `${plural(withExpiring, "repository has", "repositories have")} exceptions ending within ${EXPIRING_DAYS} days`,
    notSetUp && `${plural(notSetUp, "repository is", "repositories are")} not set up yet`,
  ].filter(Boolean) as string[];
  const summary = attention.length ? `Needs attention: ${attention.join(", ")}.` : "Nothing needs your attention right now.";

  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [org.account_login]]}
        title={org.account_login}
        lead="See how each repository in this organization is doing, and what needs attention."
      />
      <OrgTabs id={org.id} current="overview" role={role} />
      {rows.length === 0 && (
        <Empty>
          There are no repositories here that you can open yet. <a href="/dashboard">Back to the dashboard</a>
        </Empty>
      )}
      {rows.length > 0 && (
        <>
          <Notice tone={attention.length ? "warn" : "ok"}>{summary}</Notice>
          <div className="stats">
            <HintStat
              label="Health score"
              value={overall ? overall.score : "No score yet"}
              tone={overall ? (overall.score >= 80 ? "ok" : overall.score < 50 ? "bad" : undefined) : undefined}
              hint={
                overall
                  ? `Out of 100, from ${overall.scored} of the ${plural(rows.length, "repository", "repositories")} you can open.${overall.change === null ? "" : ` ${changeText(overall.change).replace(/^./, (c) => c.toUpperCase())}.`}`
                  : "It needs an analysed main branch in one of these repositories."
              }
            />
            <HintStat label="Repositories" value={rows.length} hint="The ones you can open." />
            <HintStat label="Protected" value={rows.length - notSetUp} hint="Set up, so every pull request is checked." />
            <HintStat label="With new rule breaks" value={withNew} tone={withNew ? "bad" : "ok"} hint="On the main branch. Someone should fix these." />
            <HintStat label="With expired exceptions" value={withExpired} tone={withExpired ? "bad" : undefined} hint="An exception switches a rule off for some files until a date." />
          </div>
          <TableWrap>
            <table>
              <thead>
                <tr><th>Repository</th><th>Health score</th><th>Status</th><th>Needs attention</th><th>Known issues</th><th>Last pull request check</th></tr>
              </thead>
              <tbody>
                {rows.map(({ repo, row, expired, expiring, checked }) => {
                  const notes = [
                    row?.complete === 1 && row.new_count > 0 && <span key="new" className="badge bad">{plural(row.new_count, "new rule break", "new rule breaks")}</span>,
                    expired > 0 && <span key="expired" className="badge bad">{plural(expired, "exception expired", "exceptions expired")}</span>,
                    expiring > 0 && <span key="expiring" className="badge warn">{plural(expiring, "exception ends soon", "exceptions end soon")}</span>,
                    row && row.complete !== 1 && <span key="incomplete" className="badge warn">Last check could not read all the code</span>,
                  ].filter(Boolean);
                  return (
                    <tr key={repo.id}>
                      <td><a href={`/repos/${repo.id}/drift`}>{repo.full_name}</a></td>
                      <td><ScoreCell of={healths.get(repo.id)} /></td>
                      <td><span className={`badge ${STATUS[repo.status]?.tone ?? ""}`}>{STATUS[repo.status]?.label ?? "Not set up"}</span></td>
                      <td>{notes.length ? notes : row ? <span className="muted">Nothing</span> : <span className="muted">Not checked yet</span>}</td>
                      <td>{row?.complete === 1 ? row.baseline_count : <span className="muted">-</span>}</td>
                      <td className="muted">{checked ?? "Never"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
          <p className="muted small">Known issues are problems that were there before Voxium. They don't block anyone. The lowest health score comes first, and each repository counts towards
            the organization's score by its size. <a href="/docs/health-score">How the score is worked out</a></p>
        </>
      )}
    </>
  );
}
