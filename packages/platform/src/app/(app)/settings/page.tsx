import { redirect } from "next/navigation";
import { SignOutButton } from "@/components/sign-out";
import { currentUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { listOrgsForUser } from "@/lib/store";
import { getDigestEmail } from "@/lib/notify";
import { hasGithub, listIdentities, passwordHash } from "@/lib/accounts";
import { providerEnabled } from "@/lib/oauth";
import { personal } from "@/lib/session-access";
import { ssoOrgsOf } from "@/lib/sso-store";
import { Empty, ErrorNotice, Notice, PageHeader, TableWrap } from "@/components/ui";

export const dynamic = "force-dynamic";

const ROLE: Record<string, string> = { owner: "Owner", team_leader: "Team Leader", member: "Member" };

/**
 * Your account: who GitHub says you are, what Voxium keeps about you, your organizations and roles, and the ways out:
 * signing out here and revoking Voxium's access on GitHub.
 */
export default async function AccountSettingsPage({ searchParams }: { searchParams: Promise<{ error?: string; sent?: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/signin");
  const env = getEnv();
  // A company's provider vouched for this session: it shows nothing of the account that the company does not know.
  if (!personal(user)) return <CompanySession name={user.name} login={user.login} error={(await searchParams).error} />;
  const sso = (await ssoOrgsOf(env.DB, user.id)).filter((o) => o.email);
  const orgs = await listOrgsForUser(env.DB, user);
  const digest = await getDigestEmail(env.DB, user.id);
  const identities = await listIdentities(env.DB, user.id);
  const hasPassword = !!(await passwordHash(env.DB, user.id));
  const github = hasGithub(user);
  const { error, sent } = await searchParams;
  const emailReady = Boolean(env.EMAIL && env.EMAIL_FROM);
  const authorization = `https://github.com/settings/connections/applications/${encodeURIComponent(env.GITHUB_CLIENT_ID)}`;

  return (
    <>
      <PageHeader crumbs={[["Dashboard", "/dashboard"], ["Settings"]]} title="Your settings" lead="Choose how you sign in and what Voxium emails you." />
      <ErrorNotice error={error} />
      {typeof sent === "string" && (
        <Notice tone="info">
          We sent a link to {sent.slice(0, 254)}, unless another account uses it. Open it within 24 hours to change your address.
        </Notice>
      )}

      <section className="card settings-card" id="profile">
        <h3>Your account</h3>
        <p className="hint">Who you are in Voxium.</p>
        <dl className="kv">
          <dt>Email</dt>
          <dd>
            {user.email ? (
              <>
                {user.email} {user.email_verified === 1 ? <span className="badge ok">Verified</span> : <span className="badge warn">Not verified</span>}
              </>
            ) : (
              <span className="muted">None</span>
            )}
          </dd>
          <dt>GitHub</dt>
          <dd>{github ? <a href={`https://github.com/${encodeURIComponent(user.login)}`}>{user.login}</a> : <span className="muted">Not connected</span>}</dd>
          <dt>Name</dt>
          <dd>{user.name ?? <span className="muted">Not set on GitHub</span>}</dd>
        </dl>
        <p className="muted small">
          Voxium keeps your email, name, avatar, linked account ids, and your roles and repository access from GitHub. The{" "}
          <a href="/legal/privacy">Privacy Policy</a> says what else is kept and how to have it deleted.
        </p>
      </section>

      <section className="card settings-card" id="organizations">
        <h3>Organizations</h3>
        <p className="hint">The organizations you belong to, and your role in each.</p>
        {orgs.length === 0 ? (
          <Empty>No organizations yet. Install the Voxium GitHub app on an account or organization, then refresh your access.</Empty>
        ) : (
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Organization</th>
                  <th>Your role</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {orgs.map((o) => (
                  <tr key={o.id}>
                    <td>
                      <a href={`/orgs/${o.id}/overview`}>{o.account_login}</a>
                    </td>
                    <td>{ROLE[o.role] ?? o.role}</td>
                    <td>
                      <a href={`/orgs/${o.id}/settings`}>Organization settings</a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </section>

      <section className="card settings-card" id="notifications">
        <div className="row">
          <h3>Weekly email</h3>
          <span className={`badge ${digest ? "ok" : ""}`}>{digest ? "On" : "Off"}</span>
        </div>
        <p className="hint">
          Each Monday: new rule breaks, known issues, change requests waiting and exceptions ending soon. We use this address only for this email.
        </p>
        {!emailReady && <p className="muted small">Email is not set up on this Voxium yet, so nothing is sent. Slack works without it.</p>}
        <form method="post" action="/api/settings/notifications" className="form-actions">
          <input type="hidden" name="action" value="save" />
          <input type="email" name="email" required maxLength={254} defaultValue={digest?.email} placeholder="you@example.com" aria-label="Email address" />
          <button type="submit">{digest ? "Save this address" : "Send me the weekly email"}</button>
        </form>
        {digest && (
          <form method="post" action="/api/settings/notifications">
            <input type="hidden" name="action" value="stop" />
            <button type="submit" className="secondary">Stop the weekly email</button>
          </form>
        )}
      </section>

      <section className="card settings-card" id="email">
        <h3>{user.email ? "Change your email address" : "Add an email address"}</h3>
        <p className="hint">We send a link to the new address. It changes once you open it{user.email ? ", and we tell the old one" : ""}.</p>
        <form method="post" action="/api/settings/email" className="settings-password">
          <label>
            New email address
            <input type="email" name="email" required maxLength={254} autoComplete="email" />
          </label>
          {hasPassword && (
            <label>
              Your current password
              <input type="password" name="password" required autoComplete="current-password" maxLength={200} />
            </label>
          )}
          <button type="submit">Send a confirmation link</button>
        </form>
      </section>

      <section className="card settings-card" id="signin">
        <h3>Ways to sign in</h3>
        <p className="hint">Any of these signs you in to the same account.</p>
        <ul className="settings-links">
          <li>
            <strong>Email and password</strong>: {hasPassword ? "Set" : "Not set"}
          </li>
          <li>
            <strong>GitHub</strong>: {github ? `Connected as ${user.login}` : <a href="/api/auth/login">Connect</a>}
          </li>
          {(["gitlab", "google"] as const).map((p) => {
            const linked = identities.find((i) => i.provider === p);
            const name = p === "gitlab" ? "GitLab" : "Google";
            if (!linked && !providerEnabled(env, p)) return null;
            return (
              <li key={p}>
                <strong>{name}</strong>:{" "}
                {linked ? (
                  <>
                    Connected{linked.email ? ` (${linked.email})` : ""}{" "}
                    <form method="post" action="/api/settings/signin" className="inline-form">
                      <input type="hidden" name="action" value="unlink" />
                      <input type="hidden" name="provider" value={p} />
                      <button type="submit" className="secondary">Disconnect {name}</button>
                    </form>
                  </>
                ) : (
                  <a href={`/api/auth/oauth/${p}?mode=link`}>Connect</a>
                )}
              </li>
            );
          })}
          {sso.map((o) => (
            <li key={`sso-${o.org_id}`}>
              <strong>{o.account_login}</strong>: Connected ({o.email}), for this organization only{" "}
              <form method="post" action="/api/settings/signin" className="inline-form">
                <input type="hidden" name="action" value="unlink_sso" />
                <input type="hidden" name="org" value={o.org_id} />
                <button type="submit" className="secondary">Disconnect {o.account_login}</button>
              </form>
            </li>
          ))}
        </ul>
        {(user.email_verified === 1 || hasPassword) && (
          <form method="post" action="/api/settings/signin" className="settings-password">
            <input type="hidden" name="action" value="password" />
            {hasPassword && (
              <label>
                Current password
                <input type="password" name="current" required autoComplete="current-password" maxLength={200} />
              </label>
            )}
            <label>
              {hasPassword ? "New password" : "Password"}
              <input type="password" name="password" required minLength={10} maxLength={200} autoComplete="new-password" />
            </label>
            <button type="submit">{hasPassword ? "Change password" : "Set a password"}</button>
            <p className="muted small">This signs you out everywhere else.</p>
          </form>
        )}
      </section>

      <section className="card settings-card" id="session">
        <h3>Signing in and out</h3>
        <p className="hint">You stay signed in for 8 hours. Refresh from GitHub reads your organizations, roles and repositories from GitHub again.</p>
        <div className="form-actions">
          {github && (
            <a className="btn secondary" href="/api/auth/login">
              Refresh from GitHub
            </a>
          )}
          <SignOutButton className="btn secondary" />
        </div>
        <p className="muted small">
          To stop Voxium signing you in with GitHub, revoke it on GitHub. This does not remove the Voxium app from your organizations; their admins
          do that.
        </p>
        <a className="btn danger" href={authorization}>
          Revoke Voxium on GitHub
        </a>
      </section>
    </>
  );
}

/** The settings of someone signed in with their company's account: who that is, and how to reach the rest. */
function CompanySession({ name, login, error }: { name: string | null; login: string; error?: string }) {
  return (
    <>
      <PageHeader crumbs={[["Dashboard", "/dashboard"], ["Settings"]]} title="Your settings" lead="You signed in with your company's account." />
      <ErrorNotice error={error} />
      <section className="card settings-card" id="profile">
        <h3>Your account</h3>
        <dl className="kv">
          <dt>Signed in as</dt>
          <dd>{login}</dd>
          <dt>Name</dt>
          <dd>{name ?? <span className="muted">Not set</span>}</dd>
        </dl>
        <p className="muted small">
          Your company&apos;s sign-in opens your company&apos;s organization only, and cannot change how you sign in, your address or your other organizations.
          To do that, sign out and sign in your own way. If you have none yet, <strong>Forgot your password</strong> on the sign-in page emails you a link
          to choose a password.
        </p>
        <SignOutButton className="btn secondary" />
      </section>
    </>
  );
}
