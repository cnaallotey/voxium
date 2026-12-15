import { notFound, redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { openOwnedOrg } from "@/lib/open-org";
import { leaderScopes } from "@/lib/leader-scope";
import { listPeople, listReposForUser } from "@/lib/store";
import { pendingInvites } from "@/lib/workspaces";
import { ErrorNotice, OrgTabs, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";

const ROLE: Record<string, string> = { owner: "Owner", team_leader: "Team Leader", member: "Member" };

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}

export default async function PeoplePage({ params, searchParams }: Props) {
  if (!(await currentUser())) redirect("/signin");
  const open = await openOwnedOrg((await params).id);
  if (!open) notFound();
  const { env, org, user } = open;
  const { error } = await searchParams;
  const people = await listPeople(env.DB, org.id);
  const isOrg = org.account_type === "Organization";
  const workspace = org.account_type === "Workspace";
  const invites = workspace ? await pendingInvites(env.DB, org.id) : [];
  const members = `/api/orgs/${org.id}/members`;
  // Which repositories each Team Leader leads, when an Owner chose some.
  const scopes = await leaderScopes(env.DB, org.id);
  const repos = people.some((p) => p.role === "team_leader") ? await listReposForUser(env.DB, user.id, org.id) : [];
  const repoName = new Map(repos.map((r) => [r.id, r.full_name]));

  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [org.account_login, `/orgs/${org.id}/overview`], ["People"]]}
        title="People"
        meta={<span>{people.length} {people.length === 1 ? "person" : "people"}</span>}
        lead="See who has which role, and what each role can do."
      />
      <OrgTabs id={org.id} current="people" role="owner" />
      <ErrorNotice error={error} />
      <section className="card">
        <dl className="kv">
          <dt>Owner</dt>
          <dd>Manages people and settings, and can approve changes to the rules.</dd>
          <dt>Team Leader</dt>
          <dd>Approves changes to the rules and edits the organization rules. An Owner can limit a Team Leader to some repositories: in the others they are a Member.</dd>
          <dt>Module owner</dt>
          <dd>
            Named in a module&apos;s <code>owners</code> in <code>voxium/architecture.json</code>. Approves, with a GitHub review, changes to the rules about that module
            alone and to the contracts it owns. Changing who owns what needs an Owner or Team Leader.
          </dd>
          <dt>Member</dt>
          <dd>Works in the repositories and can request changes to the rules.</dd>
        </dl>
        <p className="muted small">
          {workspace
            ? "Owners invite people by email and choose their roles. A workspace always keeps at least one Owner."
            : isOrg
            ? "Owners are the organization's admins on GitHub. People show up here after they sign in to Voxium once."
            : "This is a personal account, so you are its only Owner. You can approve your own rule changes, with a reason, in Voxium."}
        </p>
      </section>
      <div className="list">
        {people.map((p) => (
          <div className="item" key={p.user_id}>
            <div>
              <span className="item-title">{p.login}</span> <span className={`badge ${p.role === "member" ? "" : "info"}`}>{ROLE[p.role] ?? p.role}</span>
              {p.state !== "active" && <span className="badge warn">No access right now</span>}
              {p.role === "team_leader" && (
                <span className="muted small">
                  {" "}
                  {!scopes.has(p.user_id) ? "Leads every repository" : scopes.get(p.user_id)!.length ? `Leads ${scopes.get(p.user_id)!.map((id) => repoName.get(id) ?? `repository ${id}`).join(", ")}` : "Leads no repository: its repositories were removed"}
                </span>
              )}
            </div>
            {p.role === "team_leader" && repos.length > 0 && (
              <details className="leader-scope">
                <summary className="secondary">Choose repositories</summary>
                <form method="post" action={`/api/orgs/${org.id}/leader-repos`} className="stack">
                  <input type="hidden" name="user" value={p.user_id} />
                  <label>
                    <input type="radio" name="scope" value="all" defaultChecked={!scopes.has(p.user_id)} /> Every repository
                  </label>
                  <label>
                    <input type="radio" name="scope" value="some" defaultChecked={scopes.has(p.user_id)} /> Only these:
                  </label>
                  <fieldset className="repo-choices">
                    <legend className="visually-hidden">Repositories {p.login} leads</legend>
                    {repos.map((r) => (
                      <label key={r.id}>
                        <input type="checkbox" name="repo" value={r.id} defaultChecked={scopes.get(p.user_id)?.includes(r.id) ?? false} /> {r.full_name}
                      </label>
                    ))}
                  </fieldset>
                  <button type="submit">Save</button>
                </form>
              </details>
            )}
            {workspace && (
              <div className="form-actions">
                <form method="post" action={members} className="form-actions">
                  <input type="hidden" name="action" value="role" />
                  <input type="hidden" name="user" value={p.user_id} />
                  <select name="role" defaultValue={p.role} aria-label={`Role of ${p.login}`}>
                    <option value="owner">Owner</option>
                    <option value="team_leader">Team Leader</option>
                    <option value="member">Member</option>
                  </select>
                  <button type="submit" className="secondary">Change role</button>
                </form>
                <form method="post" action={members}>
                  <input type="hidden" name="action" value="remove" />
                  <input type="hidden" name="user" value={p.user_id} />
                  <button type="submit" className="danger">Remove from workspace</button>
                </form>
              </div>
            )}
            {isOrg && p.role !== "owner" && (
              <form method="post" action={`/api/orgs/${org.id}/roles`}>
                <input type="hidden" name="user" value={p.user_id} />
                <input type="hidden" name="role" value={p.role === "team_leader" ? "member" : "team_leader"} />
                <button type="submit" className={p.role === "team_leader" ? "secondary" : undefined}>
                  {p.role === "team_leader" ? "Remove as Team Leader" : "Make Team Leader"}
                </button>
              </form>
            )}
          </div>
        ))}
      </div>
      {workspace && (
        <section className="card settings-card" id="invite">
          <h3>Invite someone</h3>
          {invites.length > 0 && (
            <ul className="settings-links">
              {invites.map((i) => (
                <li key={i.email}>
                  {i.email}, invited as {ROLE[i.role] ?? i.role}, until {i.expires_at.slice(0, 10)}{" "}
                  <form method="post" action={members} className="inline-form">
                    <input type="hidden" name="action" value="revoke" />
                    <input type="hidden" name="email" value={i.email} />
                    <button type="submit" className="secondary">Cancel invitation</button>
                  </form>
                </li>
              ))}
            </ul>
          )}
          <form method="post" action={members} className="form-actions">
            <input type="hidden" name="action" value="invite" />
            <input type="email" name="email" required maxLength={254} placeholder="name@example.com" aria-label="Email address" />
            <select name="role" defaultValue="member" aria-label="Role">
              <option value="member">Member</option>
              <option value="team_leader">Team Leader</option>
              <option value="owner">Owner</option>
            </select>
            <button type="submit">Send invitation</button>
          </form>
          <p className="muted small">They join by signing in with that email address once it is verified. The invitation lasts 7 days.</p>
        </section>
      )}
    </>
  );
}
