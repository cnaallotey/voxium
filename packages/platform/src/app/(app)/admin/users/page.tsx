import { notFound } from "next/navigation";
import { currentAdmin, isAdmin, listUsers } from "@/lib/admin";
import { Empty, ErrorNotice, Notice, PageHeader, TableWrap } from "@/components/ui";

const METHOD: Record<string, string> = { password: "Password", github: "GitHub", google: "Google", gitlab: "GitLab" };

export const dynamic = "force-dynamic";

interface Props {
  searchParams: Promise<{ q?: string; status?: string; page?: string; error?: string; done?: string }>;
}

/** Every account, newest first: find one by address, login or name, and open it to act on it. */
export default async function AdminUsersPage({ searchParams }: Props) {
  const ctx = await currentAdmin();
  if (!ctx) notFound();
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  const status = sp.status === "suspended" || sp.status === "unverified" ? sp.status : "";
  const page = Math.max(1, Math.min(10_000, Number(sp.page) || 1));
  const { rows, total } = await listUsers(ctx.env.DB, q, page, status);
  const pages = Math.max(1, Math.ceil(total / 50));
  const link = (p: number) => `/admin/users?${new URLSearchParams({ ...(q ? { q } : {}), ...(status ? { status } : {}), page: String(p) })}`;

  return (
    <>
      <PageHeader
        crumbs={[["Admin", "/admin"], ["Accounts"]]} title="Accounts"
        meta={<span>{total} {total === 1 ? "account" : "accounts"}</span>}
        lead="Find an account by email, login or name, then open it to manage it."
      />
      <ErrorNotice error={sp.error} />
      {sp.done === "deleted" && <Notice tone="info">The account was deleted.</Notice>}
      <form method="get" action="/admin/users" className="dash-filter" role="search">
        <input type="search" name="q" defaultValue={q} placeholder="Email, login or name" aria-label="Find an account" maxLength={100} />
        <select name="status" defaultValue={status} aria-label="Status">
          <option value="">Any status</option>
          <option value="suspended">Suspended</option>
          <option value="unverified">Email not verified</option>
        </select>
        <button type="submit" className="secondary">Find accounts</button>
        {(q || status) && <a href="/admin/users">Clear search</a>}
      </form>
      <TableWrap>
        <table>
          <thead>
            <tr>
              <th>Account</th>
              <th>Email</th>
              <th>Signs in with</th>
              <th>Organizations</th>
              <th>Joined</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((u) => (
              <tr key={u.id}>
                <td>
                  <a href={`/admin/users/${u.id}`}>{u.name ?? u.login}</a>
                  {u.name && <div className="muted small">{u.login}</div>}
                </td>
                <td>
                  {u.email ?? <span className="muted">None</span>}
                  {u.email && u.email_verified !== 1 && <span className="badge warn">Not verified</span>}
                </td>
                <td className="muted small">{[u.has_password ? "password" : null, u.github_id > 0 ? "github" : null, ...(u.identities ?? "").split(",").filter(Boolean)]
                    .filter((m): m is string => Boolean(m))
                    .map((m) => METHOD[m] ?? m)
                    .join(", ") || "None"}</td>
                <td>{u.orgs}</td>
                <td className="muted small">{u.created_at?.slice(0, 10)}</td>
                <td>
                  {u.suspended_at ? <span className="badge bad">Suspended</span> : <span className="badge ok">Active</span>}
                  {isAdmin(ctx.env, u) && <span className="badge info">Admin</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
      {rows.length === 0 && (
        <Empty>
          No accounts match. <a href="/admin/users">Clear the search</a>
        </Empty>
      )}
      {pages > 1 && (
        <div className="form-actions">
          {page > 1 && <a className="btn secondary" href={link(page - 1)}>Newer</a>}
          <span className="muted small">Page {page} of {pages}</span>
          {page < pages && <a className="btn secondary" href={link(page + 1)}>Older</a>}
        </div>
      )}
    </>
  );
}
