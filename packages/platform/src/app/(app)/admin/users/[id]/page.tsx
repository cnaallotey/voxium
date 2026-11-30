import { notFound } from "next/navigation";
import { adminUser, currentAdmin, isAdmin, userMemberships } from "@/lib/admin";
import { ErrorNotice, Notice, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; done?: string }>;
}

const ROLE: Record<string, string> = { owner: "Owner", team_leader: "Team Leader", member: "Member" };

const DONE: Record<string, string> = {
  suspended: "The account is suspended and signed out everywhere.",
  unsuspended: "The account can sign in again.",
  signed_out: "Every session of the account ended.",
  verification_sent: "A verification link was sent.",
  email_verified: "The address is marked as verified.",
  reset_sent: "A password reset link was sent.",
  membership_removed: "They are no longer in that workspace.",
};

/** One account: who it is, where it belongs, and what an admin can do to it. */
export default async function AdminUserPage({ params, searchParams }: Props) {
  const ctx = await currentAdmin();
  if (!ctx) notFound();
  const id = Number((await params).id);
  const u = Number.isInteger(id) ? await adminUser(ctx.env.DB, id) : null;
  if (!u) notFound();
  const { error, done } = await searchParams;
  const memberships = await userMemberships(ctx.env.DB, u.id);
  const self = u.id === ctx.admin.id;
  const admin = isAdmin(ctx.env, u);
  const action = `/api/admin/users/${u.id}`;
  const methods = [u.has_password ? "Email and password" : null, u.github_id > 0 ? `GitHub (${u.login})` : null, ...(u.identities ?? "").split(",").filter(Boolean).map((p) => (p === "google" ? "Google" : "GitLab"))].filter(Boolean);

  return (
    <>
      <PageHeader
        crumbs={[["Admin", "/admin"], ["Accounts", "/admin/users"], [u.name ?? u.login]]}
        title={u.name ?? u.login}
        lead="Who this account is, where it belongs, and what you can do with it."
        meta={
          <>
            {u.suspended_at ? <span className="badge bad">Suspended</span> : <span className="badge ok">Active</span>}
            {admin && <span className="badge info">Admin</span>}
            <span>#{u.id}</span>
          </>
        }
      />
      <ErrorNotice error={error} />
      {done && DONE[done] && <Notice tone="info">{DONE[done]}</Notice>}

      <section className="card settings-card">
        <h3>Account</h3>
        <dl className="kv">
          <dt>Login</dt>
          <dd>{u.login}</dd>
          <dt>Email</dt>
          <dd>
            {u.email ?? <span className="muted">None</span>} {u.email && (u.email_verified === 1 ? <span className="badge ok">Verified</span> : <span className="badge warn">Not verified</span>)}
          </dd>
          <dt>Signs in with</dt>
          <dd>{methods.join(", ") || <span className="muted">None</span>}</dd>
          <dt>Joined</dt>
          <dd>{u.created_at}</dd>
          {u.suspended_at && (
            <>
              <dt>Suspended</dt>
              <dd>
                {u.suspended_at}: {u.suspended_reason}
              </dd>
            </>
          )}
        </dl>
      </section>

      <section className="card settings-card">
        <h3>Organizations and workspaces</h3>
        {memberships.length === 0 ? (
          <p className="muted">None.</p>
        ) : (
          <ul className="settings-links">
            {memberships.map((m) => (
              <li key={m.org_id}>
                <strong>{m.account_login}</strong> <span className="muted small">{m.account_type === "Workspace" ? "workspace" : "GitHub"}</span>, {ROLE[m.role] ?? m.role}
                {m.state !== "active" && <span className="badge warn">{m.state}</span>}
                {m.account_type === "Workspace" && (
                  <form method="post" action={action} className="inline-form">
                    <input type="hidden" name="action" value="remove_membership" />
                    <input type="hidden" name="org" value={m.org_id} />
                    <button type="submit" className="secondary">Remove from workspace</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card settings-card">
        <h3>Actions</h3>
        <div className="form-actions">
          {u.email && u.email_verified !== 1 && (
            <>
              <form method="post" action={action}>
                <input type="hidden" name="action" value="resend_verification" />
                <button type="submit" className="secondary">Resend the verification email</button>
              </form>
              <form method="post" action={action}>
                <input type="hidden" name="action" value="verify_email" />
                <button type="submit" className="secondary">Mark the address verified</button>
              </form>
            </>
          )}
          {u.email && u.email_verified === 1 && (
            <form method="post" action={action}>
              <input type="hidden" name="action" value="send_reset" />
              <button type="submit" className="secondary">Send a password reset link</button>
            </form>
          )}
          {!self && (
            <form method="post" action={action}>
              <input type="hidden" name="action" value="signout" />
              <button type="submit" className="secondary">Sign out everywhere</button>
            </form>
          )}
          {u.suspended_at && (
            <form method="post" action={action}>
              <input type="hidden" name="action" value="unsuspend" />
              <button type="submit">Lift the suspension</button>
            </form>
          )}
        </div>
      </section>

      {!self && !admin && (
        <section className="card settings-card admin-danger">
          <h3>Suspend or delete</h3>
          {!u.suspended_at && (
            <form method="post" action={action} className="form-actions">
              <input type="hidden" name="action" value="suspend" />
              <input type="text" name="reason" required minLength={3} maxLength={300} placeholder="Why, for the admin log" aria-label="Reason" />
              <button type="submit" className="danger">Suspend the account</button>
            </form>
          )}
          <form method="post" action={action} className="form-actions">
            <input type="hidden" name="action" value="delete" />
            <input type="text" name="confirm" required placeholder={`Type ${u.email ?? u.login} to confirm`} aria-label="Confirm" autoComplete="off" />
            <button type="submit" className="danger">Delete the account</button>
          </form>
          <p className="muted small">
            Deleting removes the account, its sign-in methods and memberships. The history of rule changes keeps the names it recorded. This cannot be undone.
          </p>
        </section>
      )}
    </>
  );
}
