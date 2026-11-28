import type { ReactNode } from "react";
import { currentUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { listOrgsForUser, listReposForUser } from "@/lib/store";
import { Mark } from "@/components/mark";
import { Icon } from "@/components/marketing";
import "./app.css";

const DOT: Record<string, string> = { active: "ok", setup_pr_open: "warn" };

/** Organizations and repositories for the sidebar: what the dashboard lists, from the access on record. */
async function sidebarData(userId: number) {
  const env = getEnv();
  const orgs = await listOrgsForUser(env.DB, userId);
  return Promise.all(orgs.map(async (o) => ({ org: o, repos: await listReposForUser(env.DB, userId, o.id) })));
}

/** The signed-in app: a sidebar with every organization and repository, and the page beside it. Dark, like the site. */
export default async function AppLayout({ children }: { children: ReactNode }) {
  // A page must not fail because the shell could not tell who is signed in or list the repositories.
  const user = await currentUser().catch(() => null);
  const orgs = user ? await sidebarData(user.id).catch(() => []) : [];

  const nav = (
    <>
      <nav className="side-nav" aria-label="Main">
        {user && (
          <a href="/dashboard" className="side-link">
            <Icon name="layers" size={17} /> Dashboard
          </a>
        )}
        {orgs.map(({ org, repos }) => {
          const manager = org.role === "owner" || org.role === "team_leader";
          return (
            <div className="side-group" key={org.id}>
              <p className="side-label">
                <span>{org.account_login}</span>
                <em>{org.role.replace("_", " ")}</em>
              </p>
              <a href={`/orgs/${org.id}/overview`} className="side-link">
                <Icon name="chart" size={16} /> Overview
              </a>
              {manager && (
                <a href={`/orgs/${org.id}/rules`} className="side-link">
                  <Icon name="shield" size={16} /> Organization rules
                </a>
              )}
              {org.role === "owner" && (
                <a href={`/orgs/${org.id}`} className="side-link">
                  <Icon name="bot" size={16} /> People
                </a>
              )}
              {org.role === "owner" && (
                <a href={`/orgs/${org.id}/audit`} className="side-link">
                  <Icon name="file" size={16} /> Audit log
                </a>
              )}
              {repos.length > 0 && <p className="side-sub">Repositories</p>}
              {repos.filter((r) => r.status !== "connected").map((r) => (
                <a key={r.id} href={`/repos/${r.id}`} className="side-link repo" title={r.full_name}>
                  <span className={`side-dot ${DOT[r.status] ?? ""}`} aria-hidden="true" />
                  <span className="side-repo">{r.full_name.split("/")[1] ?? r.full_name}</span>
                </a>
              ))}
              {repos.some((r) => r.status === "connected") && (
                <a href={`/dashboard#org-${org.id}`} className="side-link repo side-more">
                  <span className="side-dot" aria-hidden="true" />
                  <span className="side-repo">All {repos.length} repositories</span>
                </a>
              )}
            </div>
          );
        })}
        <div className="side-group">
          <p className="side-label">
            <span>Learn</span>
          </p>
          <a href="/docs" className="side-link">
            <Icon name="file" size={16} /> Docs
          </a>
          <a href="/how-it-works" className="side-link">
            <Icon name="spark" size={16} /> How it works
          </a>
          <a href="/agents" className="side-link">
            <Icon name="terminal" size={16} /> For agents
          </a>
          <a href="/security" className="side-link">
            <Icon name="lock" size={16} /> Security
          </a>
        </div>
      </nav>
      <div className="side-user">
        {user ? (
          <>
            <span className="side-avatar" aria-hidden="true">
              {user.login.slice(0, 1).toUpperCase()}
            </span>
            <a href="/settings" className="side-login" title="Account settings">{user.login}</a>
            <a href="/api/auth/logout" className="side-out" title="Sign out">
              Sign out
            </a>
          </>
        ) : (
          <a className="btn" href="/api/auth/login">
            <Icon name="github" size={16} /> Sign in with GitHub
          </a>
        )}
      </div>
    </>
  );

  return (
    <div className="app">
      <a className="app-skip" href="#main">Skip to content</a>
      <aside className="side">
        <a href="/" className="side-brand" aria-label="Voxium home">
          <Mark size={20} />
          <span>Voxium</span>
        </a>
        {nav}
      </aside>
      <header className="app-top">
        <a href="/" className="side-brand" aria-label="Voxium home">
          <Mark size={20} />
          <span>Voxium</span>
        </a>
        <details className="app-menu">
          <summary aria-label="Menu">
            <Icon name="menu" size={20} />
          </summary>
          <div className="app-menu-panel">{nav}</div>
        </details>
      </header>
      <main id="main" className="app-main">
        <div className="app-glow" aria-hidden="true" />
        <div className="app-content">{children}</div>
      </main>
    </div>
  );
}
