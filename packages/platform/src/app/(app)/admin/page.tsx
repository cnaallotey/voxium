import { notFound } from "next/navigation";
import { currentAdmin, platformStats, recentAdminAudit } from "@/lib/admin";
import { SERIES } from "@/components/chart-colors";
import { LineChart } from "@/components/charts";
import { PageHeader, Stat, TableWrap } from "@/components/ui";

export const dynamic = "force-dynamic";

/** The operators' view of this Voxium: accounts, organizations, use, and what admins did. */
export default async function AdminPage() {
  const ctx = await currentAdmin();
  if (!ctx) notFound();
  const s = await platformStats(ctx.env.DB);
  const log = await recentAdminAudit(ctx.env.DB, 15);
  return (
    <>
      <PageHeader title="Admin" lead="Everyone using this Voxium, at a glance. Only addresses in ADMIN_EMAILS can see this page." actions={<a className="btn" href="/admin/users">Manage accounts</a>} />
      <div className="stats">
        <Stat label="Accounts" value={s.users} />
        <Stat label="Sign-ups, last 7 days" value={s.signups7} />
        <Stat label="Sign-ups, last 30 days" value={s.signups30} />
        <Stat label="Verified email addresses" value={s.verified} />
        <Stat label="Suspended" value={s.suspended} tone={s.suspended ? "bad" : undefined} />
      </div>
      <section className="card viz-card">
        <h2>Sign-ups a day, last 30 days</h2>
        <LineChart label="Sign-ups a day over the last 30 days" days={s.signupsByDay.map((d) => d.day)} series={[{ name: "Sign-ups", color: SERIES.calm, values: s.signupsByDay.map((d) => d.n) }]} />
      </section>
      <div className="stats">
        <Stat label="GitHub organizations" value={s.orgs} />
        <Stat label="Workspaces" value={s.workspaces} />
        <Stat label="Repositories set up" value={`${s.activeRepos} of ${s.repos}`} />
        <Stat label="GitLab projects" value={s.gitlab} />
        <Stat label="Checks, last 7 days" value={s.checks7} />
      </div>
      <div className="viz-grid-2">
        <section className="card viz-card">
          <h2>How people sign in</h2>
          <dl className="kv">
            <dt>Email and password</dt>
            <dd>{s.methods.password}</dd>
            <dt>GitHub</dt>
            <dd>{s.methods.github}</dd>
            <dt>GitLab</dt>
            <dd>{s.methods.gitlab}</dd>
            <dt>Google</dt>
            <dd>{s.methods.google}</dd>
          </dl>
        </section>
        <section className="card viz-card">
          <h2>AI use, last 7 days</h2>
          <dl className="kv">
            <dt>Rules drafted from words</dt>
            <dd>{s.aiDrafts7}</dd>
            <dt>Advisory reviews</dt>
            <dd>{s.advisory7}</dd>
          </dl>
          <p className="muted small">Each one is a call to Anthropic.</p>
        </section>
      </div>
      <section className="card">
        <h2>Recent admin actions</h2>
        {log.length === 0 ? (
          <p className="muted">No admin actions yet.</p>
        ) : (
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>When</th>
                  <th>Admin</th>
                  <th>Action</th>
                  <th>Account</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {log.map((e, i) => (
                  <tr key={i}>
                    <td className="muted">{e.created_at}</td>
                    <td>{e.admin_email}</td>
                    <td>{e.action.charAt(0).toUpperCase() + e.action.slice(1).replace(/_/g, " ")}</td>
                    <td>{e.target_user_id ? <a href={`/admin/users/${e.target_user_id}`}>#{e.target_user_id}</a> : ""}</td>
                    <td className="muted">{e.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </section>
    </>
  );
}
